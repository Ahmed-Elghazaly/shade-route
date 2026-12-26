/**
 * Shade along paths at any moment: the sun's position from SPA, and only the
 * buildings that could possibly shade a given stretch.
 */
import type { AreaBuilding, AreaData } from '../area/types.ts';
import { bboxOf, type BBox } from '../geo/polygon.ts';
import { sunPosition } from '../sun/spa.ts';
import { intervalsLength, mergeIntervals, type Intervals } from './intervals.ts';
import {
  buildingShadowPieces,
  clipSegmentConvex,
  MAX_SHADOW,
  MIN_SUN_ELEVATION,
  SHADE_HEIGHT,
  segmentInsidePolygon,
  type Sun,
} from './shadows.ts';

export interface LineShade {
  readonly length: number;
  /** Metres in shade. */
  readonly shaded: number;
  /** Metres in shade cast by buildings whose height comes from their own tags. */
  readonly tagged: number;
  /** Shaded stretches, as distances from the start of the line. */
  readonly stretches: Intervals;
}

const CELL = 32;

export class ShadeEngine {
  readonly area: AreaData;
  readonly eyeHeight: number;
  private readonly boxes: BBox[];
  private readonly grid = new Map<number, number[]>();
  private readonly stamp: Uint32Array;
  private stampValue = 0;
  private readonly maxHeight: number;
  private readonly sunCache = new Map<number, Sun>();

  constructor(area: AreaData, eyeHeight = SHADE_HEIGHT) {
    this.area = area;
    this.eyeHeight = eyeHeight;
    this.boxes = area.buildings.map((b) => bboxOf(b.rings));
    this.stamp = new Uint32Array(area.buildings.length);
    this.maxHeight = area.buildings.reduce((m, b) => Math.max(m, b.height), 0);
    this.boxes.forEach((bb, i) => {
      for (let gx = Math.floor(bb[0] / CELL); gx <= Math.floor(bb[2] / CELL); gx++) {
        for (let gy = Math.floor(bb[1] / CELL); gy <= Math.floor(bb[3] / CELL); gy++) {
          const k = key(gx, gy);
          let l = this.grid.get(k);
          if (!l) this.grid.set(k, (l = []));
          l.push(i);
        }
      }
    });
  }

  /** Apparent sun position over the area at an instant (cached per millisecond value). */
  sunAt(timeMs: number): Sun {
    let s = this.sunCache.get(timeMs);
    if (!s) {
      const p = sunPosition({
        timeMs,
        latitude: this.area.origin.lat,
        longitude: this.area.origin.lon,
        elevation: this.area.elevation,
      });
      s = { azimuth: p.azimuth, elevation: p.elevation };
      if (this.sunCache.size > 20_000) this.sunCache.clear();
      this.sunCache.set(timeMs, s);
    }
    return s;
  }

  /**
   * Buildings that can cast shade on a box: those overlapping the box swept
   * toward the sun by the longest shadow any building here can cast.
   */
  casters(box: BBox, sun: Sun): number[] {
    const az = (sun.azimuth * Math.PI) / 180;
    const reach = Math.min(
      MAX_SHADOW,
      (this.maxHeight - this.eyeHeight) /
        Math.tan((Math.max(sun.elevation, MIN_SUN_ELEVATION) * Math.PI) / 180),
    );
    const ux = Math.sin(az) * reach;
    const uy = Math.cos(az) * reach;
    const x0 = Math.min(box[0], box[0] + ux) - 1;
    const x1 = Math.max(box[2], box[2] + ux) + 1;
    const y0 = Math.min(box[1], box[1] + uy) - 1;
    const y1 = Math.max(box[3], box[3] + uy) + 1;
    // Distance test against the swept strip, so long shadows don't drag in a whole quadrant.
    const out: number[] = [];
    const s = ++this.stampValue;
    const cx = (box[0] + box[2]) / 2;
    const cy = (box[1] + box[3]) / 2;
    const halfDiag = Math.hypot(box[2] - box[0], box[3] - box[1]) / 2;
    const dirX = Math.sin(az);
    const dirY = Math.cos(az);
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
      for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
        const list = this.grid.get(key(gx, gy));
        if (!list) continue;
        for (const i of list) {
          if (this.stamp[i] === s) continue;
          this.stamp[i] = s;
          const bb = this.boxes[i] as BBox;
          if (bb[2] < x0 || bb[0] > x1 || bb[3] < y0 || bb[1] > y1) continue;
          // Perpendicular distance from the strip's centre line, and position along it.
          const bx = (bb[0] + bb[2]) / 2 - cx;
          const by = (bb[1] + bb[3]) / 2 - cy;
          const along = bx * dirX + by * dirY;
          const across = Math.abs(bx * dirY - by * dirX);
          const r = halfDiag + Math.hypot(bb[2] - bb[0], bb[3] - bb[1]) / 2;
          if (across > r || along < -r || along > reach + r) continue;
          out.push(i);
        }
      }
    }
    return out;
  }

  /** Shade along a polyline [x0, y0, ...] with the sun fixed at one position. */
  lineShade(line: readonly number[], sun: Sun, covered = false): LineShade {
    let length = 0;
    for (let i = 2; i < line.length; i += 2) {
      length += Math.hypot(
        (line[i] as number) - (line[i - 2] as number),
        (line[i + 1] as number) - (line[i - 1] as number),
      );
    }
    if (covered || sun.elevation < MIN_SUN_ELEVATION) {
      return { length, shaded: length, tagged: length, stretches: length > 0 ? [0, length] : [] };
    }
    const box = lineBox(line);
    const cast = this.casters(box, sun);
    const az = (sun.azimuth * Math.PI) / 180;
    const cot = 1 / Math.tan((sun.elevation * Math.PI) / 180);
    const offset: [number, number] = [-Math.sin(az) * cot, -Math.cos(az) * cot];
    const pieces: ReturnType<typeof buildingShadowPieces> = [];
    for (const i of cast) {
      for (const p of buildingShadowPieces(this.area.buildings[i] as AreaBuilding, offset, this.eyeHeight)) {
        if (p.bbox[2] < box[0] || p.bbox[0] > box[2] || p.bbox[3] < box[1] || p.bbox[1] > box[3]) continue;
        pieces.push(p);
      }
    }
    let shaded = 0;
    let tagged = 0;
    let pos = 0;
    const stretches: number[] = [];
    for (let i = 2; i < line.length; i += 2) {
      const ax = line[i - 2] as number;
      const ay = line[i - 1] as number;
      const bx = line[i] as number;
      const by = line[i + 1] as number;
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const sx0 = Math.min(ax, bx);
      const sx1 = Math.max(ax, bx);
      const sy0 = Math.min(ay, by);
      const sy1 = Math.max(ay, by);
      const all: number[] = [];
      const tg: number[] = [];
      for (const p of pieces) {
        if (p.bbox[0] > sx1 || p.bbox[2] < sx0 || p.bbox[1] > sy1 || p.bbox[3] < sy0) {
          continue;
        }
        const iv = p.convex
          ? clipSegmentConvex(ax, ay, bx, by, p.rings[0] as readonly number[])
          : segmentInsidePolygon(ax, ay, bx, by, p.rings);
        for (const v of iv) {
          all.push(v);
          if (p.tagged) tg.push(v);
        }
      }
      const a = mergeIntervals(all);
      shaded += intervalsLength(a) * len;
      tagged += intervalsLength(mergeIntervals(tg)) * len;
      for (let k = 0; k < a.length; k += 2)
        stretches.push(pos + (a[k] as number) * len, pos + (a[k + 1] as number) * len);
      pos += len;
    }
    return { length, shaded, tagged, stretches: mergeIntervals(stretches, 1e-9) };
  }
}

const key = (gx: number, gy: number): number => (gx + 32768) * 65536 + (gy + 32768);

export function lineBox(line: readonly number[]): BBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < line.length; i += 2) {
    const x = line[i] as number;
    const y = line[i + 1] as number;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

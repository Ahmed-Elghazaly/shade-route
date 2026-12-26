/**
 * Exact building shadows for one position of the sun.
 *
 * A building is a prism: its footprint P, from `minHeight` to `height`. A point
 * q at height z0 (a walker's head, see {@link SHADE_HEIGHT}) is in shade when
 * the line from q toward the sun passes through a prism. A solid point at
 * height z shades the spot k(z) = (z - z0) / tan(elevation) metres away from
 * it, directly opposite the sun's azimuth. So on the plane z = z0 the shadow
 * of one building is P swept along the segment from -k(zLow) u to -k(zHigh) u,
 * where u points toward the sun's azimuth and zLow = max(minHeight, z0). That
 * sweep (a Minkowski sum of P with a segment) is exactly the union of P moved
 * to the start of the segment and, for every edge facing the direction of the
 * sweep, the parallelogram the edge traces. Nothing here is sampled: shaded
 * stretches of a path are computed as exact intervals. See docs/SHADOWS.md.
 */
import type { AreaBuilding } from '../area/types.ts';
import { pointInPolygon, type Polygon } from '../geo/polygon.ts';
import { isTaggedSource } from '../osm/heights.ts';
import { intervalsLength, mergeIntervals, type Intervals } from './intervals.ts';

/** Height above the path at which shade is judged, metres: about head and shoulders. */
export const SHADE_HEIGHT = 1.5;

/** Longest shadow modelled, metres. Beyond it the sun is so low that the whole area is in shade. */
export const MAX_SHADOW = 3000;

/**
 * Every shadow is moved this far (metres) away from the sun. Footpaths are
 * often mapped exactly along a building's wall; without the nudge a walker on
 * the sunny face of a wall would sit exactly on the shadow's edge, and
 * rounding would decide. With it, the sunny face is sunny and the shady face
 * is shady, at the cost of one centimetre.
 */
export const WALL_NUDGE = 0.01;

/** Below this apparent elevation of the sun's centre, everything counts as shaded. */
export const MIN_SUN_ELEVATION = 0.05;

export interface Sun {
  /** Degrees east of north. */
  readonly azimuth: number;
  /** Apparent (refracted) elevation of the sun's centre, degrees. */
  readonly elevation: number;
}

/** One convex quad, or one translated footprint, that is part of a building's shadow. */
interface Piece {
  /** Translated footprint (rings) or a quad (single ring of 4 vertices). */
  readonly rings: Polygon;
  readonly convex: boolean;
  readonly tagged: boolean;
  readonly building: number;
  readonly bbox: readonly [number, number, number, number];
}

export interface SegmentShade {
  /** Shaded parameter ranges on the segment, t in [0, 1]. */
  readonly all: Intervals;
  /** The part of {@link all} cast by buildings whose heights come from tags. */
  readonly tagged: Intervals;
}

const CELL = 24;

export class ShadowSet {
  readonly sun: Sun;
  /** True when the sun is down (or so low that everything is shaded). */
  readonly night: boolean;
  /** Ground offset per metre of height above {@link SHADE_HEIGHT}, toward the shadow. */
  readonly offset: readonly [number, number];
  readonly pieces: readonly Piece[];
  private readonly grid = new Map<number, number[]>();
  private readonly stamp: Uint32Array;
  private stampValue = 0;
  private readonly buildings: readonly AreaBuilding[];
  readonly eyeHeight: number;

  constructor(buildings: readonly AreaBuilding[], sun: Sun, eyeHeight = SHADE_HEIGHT) {
    this.buildings = buildings;
    this.eyeHeight = eyeHeight;
    this.sun = sun;
    this.night = sun.elevation < MIN_SUN_ELEVATION;
    const az = (sun.azimuth * Math.PI) / 180;
    const cot = this.night ? 0 : 1 / Math.tan((sun.elevation * Math.PI) / 180);
    this.offset = [-Math.sin(az) * cot, -Math.cos(az) * cot];
    const pieces: Piece[] = [];
    if (!this.night) {
      buildings.forEach((b, i) => {
        for (const p of buildingShadowPieces(b, this.offset, eyeHeight)) pieces.push({ ...p, building: i });
      });
    }
    this.pieces = pieces;
    this.stamp = new Uint32Array(pieces.length);
    pieces.forEach((p, i) => {
      const [x0, y0, x1, y1] = p.bbox;
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
        for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
          const key = cellKey(gx, gy);
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(i);
        }
      }
    });
  }

  /** Shaded parts of the straight segment (x0, y0) to (x1, y1). */
  segmentShade(x0: number, y0: number, x1: number, y1: number): SegmentShade {
    if (this.night) return { all: [0, 1], tagged: [0, 1] };
    const all: number[] = [];
    const tagged: number[] = [];
    const s = ++this.stampValue;
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gy = Math.floor(minY / CELL); gy <= Math.floor(maxY / CELL); gy++) {
        const list = this.grid.get(cellKey(gx, gy));
        if (!list) continue;
        for (const i of list) {
          if (this.stamp[i] === s) continue;
          this.stamp[i] = s;
          const p = this.pieces[i] as Piece;
          if (p.bbox[0] > maxX || p.bbox[2] < minX || p.bbox[1] > maxY || p.bbox[3] < minY) continue;
          const iv = p.convex
            ? clipSegmentConvex(x0, y0, x1, y1, p.rings[0] as readonly number[])
            : segmentInsidePolygon(x0, y0, x1, y1, p.rings);
          for (const v of iv) {
            all.push(v);
            if (p.tagged) tagged.push(v);
          }
        }
      }
    }
    return { all: mergeIntervals(all), tagged: mergeIntervals(tagged) };
  }

  /** Shaded and tagged-shaded length along a polyline [x0, y0, ...], plus shaded stretches by distance. */
  polylineShade(line: readonly number[]): {
    length: number;
    shaded: number;
    tagged: number;
    stretches: Intervals;
  } {
    let length = 0;
    let shaded = 0;
    let tagged = 0;
    const stretches: number[] = [];
    for (let i = 2; i < line.length; i += 2) {
      const ax = line[i - 2] as number;
      const ay = line[i - 1] as number;
      const bx = line[i] as number;
      const by = line[i + 1] as number;
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const sh = this.segmentShade(ax, ay, bx, by);
      shaded += intervalsLength(sh.all) * len;
      tagged += intervalsLength(sh.tagged) * len;
      for (let k = 0; k < sh.all.length; k += 2) {
        stretches.push(length + (sh.all[k] as number) * len, length + (sh.all[k + 1] as number) * len);
      }
      length += len;
    }
    return { length, shaded, tagged, stretches: mergeIntervals(stretches, 1e-9) };
  }

  /**
   * Is the point (x, y) shaded, by casting the ray toward the sun? This is an
   * independent check on the swept-shadow method (the tests compare the two),
   * and serves the map's "is it shady here" readout. Returns the index of the
   * building in the way, or -1.
   */
  rayBlocker(x: number, y: number): number {
    if (this.night) return Number.POSITIVE_INFINITY;
    const az = (this.sun.azimuth * Math.PI) / 180;
    const ux = Math.sin(az);
    const uy = Math.cos(az);
    const tanE = Math.tan((this.sun.elevation * Math.PI) / 180);
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i] as AreaBuilding;
      if (b.height <= this.eyeHeight) continue;
      // Horizontal distances along the ray at which it is between the bottom and top of the prism.
      let dLo = (Math.max(b.minHeight, this.eyeHeight) - this.eyeHeight) / tanE;
      let dHi = (b.height - this.eyeHeight) / tanE;
      if (dHi > MAX_SHADOW) {
        dLo *= MAX_SHADOW / dHi;
        dHi = MAX_SHADOW;
      }
      if (dHi <= dLo) continue;
      dLo += WALL_NUDGE;
      dHi += WALL_NUDGE;
      const iv = segmentInsidePolygon(x + ux * dLo, y + uy * dLo, x + ux * dHi, y + uy * dHi, b.rings);
      if (iv.length > 0) return i;
    }
    return -1;
  }
}

const cellKey = (gx: number, gy: number): number => (gx + 32768) * 65536 + (gy + 32768);

/** The pieces whose union is one building's shadow on the plane at the walker's head. */
export function buildingShadowPieces(
  b: AreaBuilding,
  offset: readonly [number, number],
  eyeHeight: number,
): Omit<Piece, 'building'>[] {
  if (b.height <= eyeHeight) return [];
  const tagged = isTaggedSource(b.source);
  const kLo = Math.max(b.minHeight, eyeHeight) - eyeHeight;
  const kHi = b.height - eyeHeight;
  const reach = Math.hypot(offset[0], offset[1]);
  const scale = reach * kHi > MAX_SHADOW ? MAX_SHADOW / (reach * kHi) : 1;
  const nudge = reach > 0 ? WALL_NUDGE / reach : 0;
  const ax = offset[0] * (kLo * scale + nudge);
  const ay = offset[1] * (kLo * scale + nudge);
  const dx = offset[0] * (kHi - kLo) * scale;
  const dy = offset[1] * (kHi - kLo) * scale;
  const out: Omit<Piece, 'building'>[] = [];
  const moved = b.rings.map((ring) => ring.map((v, i) => v + (i % 2 === 0 ? ax : ay)));
  out.push({ rings: moved, convex: false, tagged, bbox: ringsBox(moved) });
  if (dx === 0 && dy === 0) return out;
  for (const ring of moved) {
    const n = ring.length;
    // Rings are oriented with the solid on the left, so the outward normal of edge p->q is (qy-py, px-qx).
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      const px = ring[i] as number;
      const py = ring[i + 1] as number;
      const qx = ring[j] as number;
      const qy = ring[j + 1] as number;
      const facing = (qy - py) * dx + (px - qx) * dy;
      if (facing <= 0) continue; // back-facing edges add nothing to the sweep
      const quad = [px, py, qx, qy, qx + dx, qy + dy, px + dx, py + dy];
      out.push({ rings: [quad], convex: true, tagged, bbox: ringsBox([quad]) });
    }
  }
  return out;
}

function ringsBox(rings: Polygon): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      const x = r[i] as number;
      const y = r[i + 1] as number;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return [x0, y0, x1, y1];
}

/**
 * Parameter range of segment A->B inside a convex polygon (any orientation),
 * by Cyrus-Beck clipping. Returns [] or [t0, t1].
 */
export function clipSegmentConvex(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  ring: readonly number[],
): number[] {
  const n = ring.length;
  // Orientation sign of the ring.
  let area = 0;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    area += (ring[i] as number) * (ring[j + 1] as number) - (ring[j] as number) * (ring[i + 1] as number);
  }
  if (area === 0) return [];
  const sign = area > 0 ? 1 : -1;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const ex = (ring[j] as number) - (ring[i] as number);
    const ey = (ring[j + 1] as number) - (ring[i + 1] as number);
    // Inside is to the left of each edge for an anticlockwise ring: cross(e, p - v) >= 0.
    const num = sign * (ex * (ay - (ring[i + 1] as number)) - ey * (ax - (ring[i] as number)));
    const den = sign * (ex * dy - ey * dx);
    if (den === 0) {
      if (num < 0) return [];
      continue;
    }
    const t = -num / den;
    if (den > 0) {
      if (t > t0) t0 = t;
    } else if (t < t1) t1 = t;
    if (t0 >= t1) return [];
  }
  return [t0, t1];
}

/**
 * Parameter ranges of segment A->B inside a polygon with holes (even-odd):
 * every crossing with an edge splits the segment, and each piece's midpoint
 * decides whether it is inside.
 */
export function segmentInsidePolygon(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rings: Polygon,
): number[] {
  const ts: number[] = [0, 1];
  const dx = bx - ax;
  const dy = by - ay;
  for (const ring of rings) {
    const n = ring.length;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      const px = ring[i] as number;
      const py = ring[i + 1] as number;
      const ex = (ring[j] as number) - px;
      const ey = (ring[j + 1] as number) - py;
      const den = dx * ey - dy * ex;
      if (den === 0) continue;
      const wx = px - ax;
      const wy = py - ay;
      const t = (wx * ey - wy * ex) / den;
      const s = (wx * dy - wy * dx) / den;
      if (t > 0 && t < 1 && s >= 0 && s <= 1) ts.push(t);
    }
  }
  if (ts.length === 2) {
    return pointInPolygon(ax + dx * 0.5, ay + dy * 0.5, rings) ? [0, 1] : [];
  }
  ts.sort((a, b) => a - b);
  const out: number[] = [];
  for (let k = 1; k < ts.length; k++) {
    const t0 = ts[k - 1] as number;
    const t1 = ts[k] as number;
    if (t1 - t0 < 1e-12) continue;
    const tm = (t0 + t1) / 2;
    if (pointInPolygon(ax + dx * tm, ay + dy * tm, rings)) {
      if (out.length > 0 && Math.abs((out[out.length - 1] as number) - t0) < 1e-12) out[out.length - 1] = t1;
      else out.push(t0, t1);
    }
  }
  return out;
}

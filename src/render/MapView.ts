/**
 * The map: a canvas in local metres, north up, with pan and zoom by mouse,
 * touch and keyboard, draggable start and end markers, and shadows drawn as
 * the exact polygons the router uses.
 */
import type { AreaBuilding, AreaData } from '../area/types.ts';
import { pointInPolygon } from '../geo/polygon.ts';
import { isTaggedSource } from '../osm/heights.ts';
import type { Point, Route } from '../route/planner.ts';
import type { ShadowSet } from '../shade/shadows.ts';
import { buildingFill, PALETTE } from './palette.ts';

export type MarkerKind = 'start' | 'end';

export interface MapCallbacks {
  /** A marker was dropped at a new place (after a drag). */
  onMarker(kind: MarkerKind, p: Point): void;
  /** The map was tapped or clicked (not dragged) at a point. */
  onTap(p: Point, screen: { x: number; y: number }): void;
  /** The pointer moved over the map (undefined when it left). */
  onHover(p: Point | undefined, screen: { x: number; y: number }): void;
}

interface View {
  cx: number;
  cy: number;
  /** Pixels per metre. */
  scale: number;
}

const MARKER_HIT = 22;

export class MapView {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private area: AreaData | undefined;
  private view: View = { cx: 0, cy: 0, scale: 1 };
  private shadows: ShadowSet | undefined;
  private pair: { shade: Route; shortest: Route } | undefined;
  private markers: Partial<Record<MarkerKind, Point>> = {};
  private hoverBuilding = -1;
  private frame = 0;
  private hatch: CanvasPattern | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag:
    | { kind: 'pan'; x: number; y: number; moved: number }
    | { kind: 'marker'; marker: MarkerKind; moved: number }
    | { kind: 'pinch'; dist: number; scale: number; mid: { x: number; y: number } }
    | undefined;
  private readonly callbacks: MapCallbacks;
  showShortest = true;

  constructor(canvas: HTMLCanvasElement, callbacks: MapCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.makeHatch();
    new ResizeObserver(() => {
      this.resize();
    }).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => {
      this.onDown(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      this.onMove(e);
    });
    canvas.addEventListener('pointerup', (e) => {
      this.onUp(e);
    });
    canvas.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId);
      this.drag = undefined;
    });
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.drag) this.callbacks.onHover(undefined, { x: 0, y: 0 });
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        this.zoomAt(
          e.clientX - r.left,
          e.clientY - r.top,
          Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)),
        );
      },
      { passive: false },
    );
    canvas.addEventListener('dblclick', (e) => {
      const r = canvas.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, e.shiftKey ? 0.5 : 2);
    });
    canvas.addEventListener('keydown', (e) => {
      this.onKey(e);
    });
  }

  private makeHatch(): void {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const g = c.getContext('2d');
    if (!g) return;
    g.strokeStyle = PALETTE.estimatedHatch;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(0, 8);
    g.lineTo(8, 0);
    g.moveTo(-2, 2);
    g.lineTo(2, -2);
    g.moveTo(6, 10);
    g.lineTo(10, 6);
    g.stroke();
    this.hatch = this.ctx.createPattern(c, 'repeat');
  }

  setArea(area: AreaData): void {
    this.area = area;
    this.fit(area.bounds);
  }

  /** Show a box (metres) with a margin. */
  fit(b: readonly [number, number, number, number], margin = 24): void {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.view = {
      cx: (b[0] + b[2]) / 2,
      cy: (b[1] + b[3]) / 2,
      scale: Math.min(
        (w - 2 * margin) / Math.max(1, b[2] - b[0]),
        (h - 2 * margin) / Math.max(1, b[3] - b[1]),
      ),
    };
    this.invalidate();
  }

  /** Frame the routes, or the markers, if any. */
  fitRoutes(): void {
    const pts: number[] = [];
    if (this.pair) pts.push(...this.pair.shade.line, ...this.pair.shortest.line);
    for (const m of Object.values(this.markers)) pts.push(m.x, m.y);
    if (pts.length < 4) return;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i] as number);
      x1 = Math.max(x1, pts[i] as number);
      y0 = Math.min(y0, pts[i + 1] as number);
      y1 = Math.max(y1, pts[i + 1] as number);
    }
    const pad = Math.max(40, 0.15 * Math.max(x1 - x0, y1 - y0));
    this.fit([x0 - pad, y0 - pad, x1 + pad, y1 + pad], 16);
  }

  setShadows(s: ShadowSet): void {
    this.shadows = s;
    this.invalidate();
  }

  setRoutes(pair: { shade: Route; shortest: Route } | undefined): void {
    this.pair = pair;
    this.invalidate();
  }

  setMarkers(m: Partial<Record<MarkerKind, Point | undefined>>): void {
    this.markers = {};
    if (m.start) this.markers.start = m.start;
    if (m.end) this.markers.end = m.end;
    this.invalidate();
  }

  setHoverBuilding(i: number): void {
    if (i !== this.hoverBuilding) {
      this.hoverBuilding = i;
      this.invalidate();
    }
  }

  /** Index of the building under a map point, or -1. */
  buildingAt(p: Point): number {
    const bs = this.area?.buildings ?? [];
    for (let i = bs.length - 1; i >= 0; i--) {
      const b = bs[i] as AreaBuilding;
      if (pointInPolygon(p.x, p.y, b.rings)) return i;
    }
    return -1;
  }

  zoomBy(f: number): void {
    this.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, f);
  }

  get metresPerPixel(): number {
    return 1 / this.view.scale;
  }

  toMap(sx: number, sy: number): Point {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return {
      x: this.view.cx + (sx - w / 2) / this.view.scale,
      y: this.view.cy - (sy - h / 2) / this.view.scale,
    };
  }

  toScreen(x: number, y: number): { x: number; y: number } {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return {
      x: w / 2 + (x - this.view.cx) * this.view.scale,
      y: h / 2 - (y - this.view.cy) * this.view.scale,
    };
  }

  private zoomAt(sx: number, sy: number, f: number): void {
    const before = this.toMap(sx, sy);
    const scale = Math.max(0.05, Math.min(40, this.view.scale * f));
    this.view.scale = scale;
    const after = this.toMap(sx, sy);
    this.view.cx += before.x - after.x;
    this.view.cy += before.y - after.y;
    this.clampView();
    this.invalidate();
  }

  private clampView(): void {
    if (!this.area) return;
    const [x0, y0, x1, y1] = this.area.bounds;
    this.view.cx = Math.max(x0, Math.min(x1, this.view.cx));
    this.view.cy = Math.max(y0, Math.min(y1, this.view.cy));
  }

  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private markerAt(s: { x: number; y: number }): MarkerKind | undefined {
    for (const kind of ['end', 'start'] as const) {
      const m = this.markers[kind];
      if (!m) continue;
      const p = this.toScreen(m.x, m.y);
      // The marker's pin head sits above its point.
      if (
        Math.hypot(p.x - s.x, p.y - 16 - s.y) < MARKER_HIT ||
        Math.hypot(p.x - s.x, p.y - s.y) < MARKER_HIT * 0.7
      ) {
        return kind;
      }
    }
    return undefined;
  }

  private onDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    const s = this.local(e);
    this.pointers.set(e.pointerId, s);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      this.drag = {
        kind: 'pinch',
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        scale: this.view.scale,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
      return;
    }
    const marker = this.markerAt(s);
    this.drag = marker ? { kind: 'marker', marker, moved: 0 } : { kind: 'pan', x: s.x, y: s.y, moved: 0 };
  }

  private onMove(e: PointerEvent): void {
    const s = this.local(e);
    const prev = this.pointers.get(e.pointerId);
    if (prev) this.pointers.set(e.pointerId, s);
    const d = this.drag;
    if (!d) {
      if (e.pointerType === 'mouse') {
        this.canvas.style.cursor = this.markerAt(s) ? 'grab' : 'crosshair';
        this.callbacks.onHover(this.toMap(s.x, s.y), s);
      }
      return;
    }
    if (d.kind === 'pinch' && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const target = Math.max(0.05, Math.min(40, (d.scale * dist) / Math.max(1, d.dist)));
      this.zoomAt(mid.x, mid.y, target / this.view.scale);
      this.view.cx -= (mid.x - d.mid.x) / this.view.scale;
      this.view.cy += (mid.y - d.mid.y) / this.view.scale;
      d.mid = mid;
      this.clampView();
      this.invalidate();
    } else if (d.kind === 'pan' && prev) {
      d.moved += Math.hypot(s.x - prev.x, s.y - prev.y);
      this.view.cx -= (s.x - prev.x) / this.view.scale;
      this.view.cy += (s.y - prev.y) / this.view.scale;
      this.clampView();
      if (d.moved > 3) this.canvas.style.cursor = 'grabbing';
      this.invalidate();
    } else if (d.kind === 'marker' && prev) {
      d.moved += Math.hypot(s.x - prev.x, s.y - prev.y);
      this.markers[d.marker] = this.toMap(s.x, s.y);
      this.invalidate();
    }
  }

  private onUp(e: PointerEvent): void {
    const s = this.local(e);
    const d = this.drag;
    this.pointers.delete(e.pointerId);
    if (d?.kind === 'pinch') {
      if (this.pointers.size === 0) this.drag = undefined;
      return;
    }
    this.drag = undefined;
    this.canvas.style.cursor = 'crosshair';
    if (!d) return;
    if (d.kind === 'marker') {
      const m = this.markers[d.marker];
      if (d.moved > 3 && m) this.callbacks.onMarker(d.marker, m);
      else this.callbacks.onTap(this.toMap(s.x, s.y), s);
    } else if (d.moved <= 6) {
      this.callbacks.onTap(this.toMap(s.x, s.y), s);
    }
  }

  private onKey(e: KeyboardEvent): void {
    const step = 60 / this.view.scale;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const mv = moves[e.key];
    if (mv) {
      this.view.cx += mv[0];
      this.view.cy += mv[1];
      this.clampView();
      this.invalidate();
      e.preventDefault();
    } else if (e.key === '+' || e.key === '=') {
      this.zoomBy(1.4);
      e.preventDefault();
    } else if (e.key === '-' || e.key === '_') {
      this.zoomBy(1 / 1.4);
      e.preventDefault();
    }
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const first = this.canvas.width === 300 && this.canvas.height === 150;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (first && this.area) this.fit(this.area.bounds);
    this.invalidate();
  }

  invalidate(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  /** Draw now (used by tests and screenshots). */
  draw(): void {
    const ctx = this.ctx;
    const dpr = this.canvas.width / Math.max(1, this.canvas.clientWidth);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PALETTE.ground;
    ctx.fillRect(0, 0, w, h);
    const area = this.area;
    if (!area) return;
    const s = this.view.scale;
    // Map transform: metres to CSS pixels, y up.
    const toMapSpace = (): void => {
      ctx.setTransform(
        dpr * s,
        0,
        0,
        -dpr * s,
        dpr * (w / 2 - this.view.cx * s),
        dpr * (h / 2 + this.view.cy * s),
      );
    };
    const vis = this.visibleBox();
    const visible = (ring: readonly number[]): boolean => {
      for (let i = 0; i < ring.length; i += 2) {
        const x = ring[i] as number;
        const y = ring[i + 1] as number;
        if (x >= vis[0] && x <= vis[2] && y >= vis[1] && y <= vis[3]) return true;
      }
      return false;
    };
    const path = (rings: readonly (readonly number[])[]): void => {
      for (const ring of rings) {
        ctx.moveTo(ring[0] as number, ring[1] as number);
        for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i] as number, ring[i + 1] as number);
        ctx.closePath();
      }
    };
    toMapSpace();
    // Area outline.
    ctx.fillStyle = '#fbf8f2';
    const [bx0, by0, bx1, by1] = area.bounds;
    ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);

    ctx.fillStyle = PALETTE.park;
    ctx.beginPath();
    for (const p of area.parks) if (p[0] && visible(p[0])) path(p);
    ctx.fill('evenodd');
    ctx.fillStyle = PALETTE.water;
    ctx.beginPath();
    for (const p of area.water) if (p[0] && visible(p[0])) path(p);
    ctx.fill('evenodd');
    ctx.strokeStyle = PALETTE.coast;
    ctx.lineWidth = 1.5 / s;
    ctx.beginPath();
    for (const line of area.coast) {
      ctx.moveTo(line[0] as number, line[1] as number);
      for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i] as number, line[i + 1] as number);
    }
    ctx.stroke();

    // Streets: casing then fill, footways thinner.
    const streets = area.edges.filter(
      (e) => e.kind === 'street' || e.kind === 'main-road' || e.kind === 'service',
    );
    const foot = area.edges.filter(
      (e) => !(e.kind === 'street' || e.kind === 'main-road' || e.kind === 'service'),
    );
    const strokeEdges = (list: typeof area.edges, width: number, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const e of list) {
        if (!visible(e.line)) continue;
        ctx.moveTo(e.line[0] as number, e.line[1] as number);
        for (let i = 2; i < e.line.length; i += 2) ctx.lineTo(e.line[i] as number, e.line[i + 1] as number);
      }
      ctx.stroke();
    };
    const streetW = Math.max(2.2 / s, 7);
    strokeEdges(streets, streetW + 1.6 / s, PALETTE.streetCasing);
    strokeEdges(streets, streetW, PALETTE.street);
    ctx.setLineDash([3 / s, 2.5 / s]);
    strokeEdges(foot, Math.max(1 / s, 1.4), PALETTE.footway);
    ctx.setLineDash([]);

    // Shadows: drawn opaque on their own layer, then laid over the ground translucently, so overlaps don't darken.
    if (this.shadows) {
      ctx.save();
      ctx.globalAlpha = PALETTE.shadowAlpha;
      ctx.fillStyle = PALETTE.shadow;
      if (this.shadows.night) {
        ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
      } else {
        // One path with nonzero fill gives a single coverage for the union.
        ctx.beginPath();
        for (const p of this.shadows.pieces) {
          if (p.bbox[0] > vis[2] || p.bbox[2] < vis[0] || p.bbox[1] > vis[3] || p.bbox[3] < vis[1]) continue;
          for (const ring of p.rings) {
            // Each piece is filled on its own winding: force anticlockwise so nonzero unions them.
            const ccw = signedArea(ring) > 0;
            const n = ring.length;
            if (ccw) {
              ctx.moveTo(ring[0] as number, ring[1] as number);
              for (let i = 2; i < n; i += 2) ctx.lineTo(ring[i] as number, ring[i + 1] as number);
            } else {
              ctx.moveTo(ring[n - 2] as number, ring[n - 1] as number);
              for (let i = n - 4; i >= 0; i -= 2) ctx.lineTo(ring[i] as number, ring[i + 1] as number);
            }
            ctx.closePath();
          }
        }
        ctx.fill('nonzero');
      }
      ctx.restore();
    }

    // Buildings.
    ctx.lineWidth = 1 / s;
    area.buildings.forEach((b, i) => {
      if (!b.rings[0] || !visible(b.rings[0])) return;
      ctx.beginPath();
      path(b.rings);
      ctx.fillStyle = buildingFill(b.height);
      ctx.fill('evenodd');
      if (!isTaggedSource(b.source) && this.hatch) {
        // Estimated heights are hatched. The pattern is laid in screen space so it doesn't scale with zoom.
        ctx.save();
        ctx.clip('evenodd');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = this.hatch;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      ctx.strokeStyle = i === this.hoverBuilding ? PALETTE.hover : PALETTE.buildingEdge;
      ctx.lineWidth = (i === this.hoverBuilding ? 2.5 : 0.8) / s;
      ctx.stroke();
    });

    // Routes.
    if (this.pair) {
      const { shade, shortest } = this.pair;
      const same = sameLine(shade.line, shortest.line);
      if (this.showShortest && !same) {
        ctx.setLineDash([7 / s, 6 / s]);
        this.strokeLine(shortest.line, 4.5 / s, PALETTE.routeCasing);
        this.strokeLine(shortest.line, 2.4 / s, PALETTE.shortest);
        ctx.setLineDash([]);
      }
      this.strokeLine(shade.line, 9 / s, PALETTE.routeCasing);
      this.strokeRoute(shade, 5.5 / s);
    }

    // Markers, in screen space.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const kind of ['start', 'end'] as const) {
      const m = this.markers[kind];
      if (!m) continue;
      const p = this.toScreen(m.x, m.y);
      drawPin(ctx, p.x, p.y, kind === 'start' ? PALETTE.start : PALETTE.end, kind === 'start' ? 'A' : 'B');
    }
    this.drawScale(h);
  }

  private visibleBox(): [number, number, number, number] {
    const a = this.toMap(0, this.canvas.clientHeight);
    const b = this.toMap(this.canvas.clientWidth, 0);
    return [a.x - 50, a.y - 50, b.x + 50, b.y + 50];
  }

  private strokeLine(line: readonly number[], width: number, color: string): void {
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(line[0] as number, line[1] as number);
    for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i] as number, line[i + 1] as number);
    ctx.stroke();
  }

  /** The shade route, coloured stretch by stretch: shade in teal, sun in orange. */
  private strokeRoute(route: Route, width: number): void {
    const ctx = this.ctx;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    const pieces = splitByStretches(route.line, route.stretches);
    for (const piece of pieces) {
      ctx.strokeStyle = piece.shaded ? PALETTE.routeShade : PALETTE.routeSun;
      ctx.beginPath();
      ctx.moveTo(piece.line[0] as number, piece.line[1] as number);
      for (let i = 2; i < piece.line.length; i += 2)
        ctx.lineTo(piece.line[i] as number, piece.line[i + 1] as number);
      ctx.stroke();
    }
  }

  private drawScale(h: number): void {
    const ctx = this.ctx;
    const target = 110 / this.view.scale;
    const pow = 10 ** Math.floor(Math.log10(target));
    const nice =
      [1, 2, 5, 10]
        .map((k) => k * pow)
        .filter((v) => v <= target)
        .pop() ?? pow;
    const px = nice * this.view.scale;
    const x = 14;
    const y = h - 18;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(x - 6, y - 18, px + 52, 26);
    ctx.strokeStyle = '#2f2c3a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + px, y);
    ctx.lineTo(x + px, y - 5);
    ctx.stroke();
    ctx.fillStyle = '#2f2c3a';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, x + px + 6, y);
  }
}

function signedArea(ring: readonly number[]): number {
  let s = 0;
  const n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    s += (ring[i] as number) * (ring[j + 1] as number) - (ring[j] as number) * (ring[i + 1] as number);
  }
  return s;
}

function sameLine(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs((a[i] as number) - (b[i] as number)) > 1e-6) return false;
  return true;
}

/** Cut a polyline into alternating shaded and sunny pieces, given shaded stretches by distance. */
export function splitByStretches(
  line: readonly number[],
  stretches: readonly number[],
): { shaded: boolean; line: number[] }[] {
  const cuts: { d: number; shaded: boolean }[] = [];
  for (let i = 0; i < stretches.length; i += 2) {
    cuts.push({ d: stretches[i] as number, shaded: true }, { d: stretches[i + 1] as number, shaded: false });
  }
  const out: { shaded: boolean; line: number[] }[] = [];
  let shaded = cuts.length > 0 && (cuts[0] as { d: number }).d <= 1e-6;
  let cur: number[] = [line[0] as number, line[1] as number];
  let ci = shaded ? 1 : 0;
  let pos = 0;
  for (let i = 2; i < line.length; i += 2) {
    const ax = line[i - 2] as number;
    const ay = line[i - 1] as number;
    const bx = line[i] as number;
    const by = line[i + 1] as number;
    const len = Math.hypot(bx - ax, by - ay);
    while (ci < cuts.length && (cuts[ci] as { d: number }).d < pos + len) {
      const c = cuts[ci] as { d: number; shaded: boolean };
      const t = len > 0 ? (c.d - pos) / len : 0;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      cur.push(px, py);
      if (cur.length >= 4) out.push({ shaded, line: cur });
      cur = [px, py];
      shaded = c.shaded;
      ci++;
    }
    cur.push(bx, by);
    pos += len;
  }
  if (cur.length >= 4) out.push({ shaded, line: cur });
  return out;
}

function drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, label: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - 4, y - 8, x - 12, y - 11, x - 12, y - 19);
  ctx.arc(x, y - 19, 12, Math.PI, 0);
  ctx.bezierCurveTo(x + 12, y - 11, x + 4, y - 8, x, y);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y - 19);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

/**
 * The walking network as a graph, with snapping of arbitrary points onto it.
 */
import type { AreaData, AreaEdge } from '../area/types.ts';

export interface Snap {
  readonly edge: number;
  /** Distance along the edge from its `from` end, metres. */
  readonly along: number;
  readonly x: number;
  readonly y: number;
  /** Straight-line distance from the requested point to the network. */
  readonly offset: number;
}

const CELL = 40;

export class WalkGraph {
  readonly edges: readonly AreaEdge[];
  readonly nodeX: Float64Array;
  readonly nodeY: Float64Array;
  readonly lengths: Float64Array;
  /** Cumulative distance at each vertex of each edge's polyline. */
  readonly cumulative: Float64Array[];
  /** Adjacency in compressed rows: for node n, entries adjStart[n] .. adjStart[n+1]-1. */
  readonly adjStart: Int32Array;
  readonly adjEdge: Int32Array;
  /** 1 if the entry walks the edge from `from` to `to`, -1 if the other way. */
  readonly adjDir: Int8Array;
  private readonly grid = new Map<number, number[]>();

  constructor(area: AreaData) {
    this.edges = area.edges;
    const n = area.nodes.length / 2;
    this.nodeX = new Float64Array(n);
    this.nodeY = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.nodeX[i] = area.nodes[2 * i] as number;
      this.nodeY[i] = area.nodes[2 * i + 1] as number;
    }
    this.lengths = new Float64Array(this.edges.length);
    this.cumulative = this.edges.map((e, i) => {
      const c = new Float64Array(e.line.length / 2);
      for (let k = 1; k < c.length; k++) {
        c[k] =
          (c[k - 1] as number) +
          Math.hypot(
            (e.line[2 * k] as number) - (e.line[2 * k - 2] as number),
            (e.line[2 * k + 1] as number) - (e.line[2 * k - 1] as number),
          );
      }
      this.lengths[i] = c[c.length - 1] as number;
      return c;
    });
    const degree = new Int32Array(n + 1);
    for (const e of this.edges) {
      degree[e.from + 1] = (degree[e.from + 1] as number) + 1;
      degree[e.to + 1] = (degree[e.to + 1] as number) + 1;
    }
    for (let i = 0; i < n; i++) degree[i + 1] = (degree[i + 1] as number) + (degree[i] as number);
    this.adjStart = degree;
    this.adjEdge = new Int32Array(2 * this.edges.length);
    this.adjDir = new Int8Array(2 * this.edges.length);
    const fill = Int32Array.from(degree);
    this.edges.forEach((e, i) => {
      const a = fill[e.from] as number;
      fill[e.from] = a + 1;
      this.adjEdge[a] = i;
      this.adjDir[a] = 1;
      const b = fill[e.to] as number;
      fill[e.to] = b + 1;
      this.adjEdge[b] = i;
      this.adjDir[b] = -1;
    });
    // Segment grid for snapping.
    this.edges.forEach((e, i) => {
      for (let k = 2; k < e.line.length; k += 2) {
        const x0 = Math.min(e.line[k - 2] as number, e.line[k] as number);
        const x1 = Math.max(e.line[k - 2] as number, e.line[k] as number);
        const y0 = Math.min(e.line[k - 1] as number, e.line[k + 1] as number);
        const y1 = Math.max(e.line[k - 1] as number, e.line[k + 1] as number);
        for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
          for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
            const key = cellKey(gx, gy);
            let l = this.grid.get(key);
            if (!l) this.grid.set(key, (l = []));
            if (l[l.length - 1] !== i) l.push(i);
          }
        }
      }
    });
  }

  get nodeCount(): number {
    return this.nodeX.length;
  }

  /** Nearest point of the network to (x, y), searching outward ring by ring. */
  snap(x: number, y: number): Snap | undefined {
    let best: Snap | undefined;
    const gx = Math.floor(x / CELL);
    const gy = Math.floor(y / CELL);
    for (let ring = 0; ring < 200; ring++) {
      // Once a candidate is found, one more ring is enough to be sure it is nearest.
      if (best && best.offset < (ring - 1) * CELL) break;
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          for (const i of this.grid.get(cellKey(gx + dx, gy + dy)) ?? []) {
            const s = this.snapToEdge(i, x, y);
            if (!best || s.offset < best.offset) best = s;
          }
        }
      }
    }
    return best;
  }

  snapToEdge(i: number, x: number, y: number): Snap {
    const e = this.edges[i] as AreaEdge;
    const cum = this.cumulative[i] as Float64Array;
    let best: Snap = { edge: i, along: 0, x: e.line[0] as number, y: e.line[1] as number, offset: Infinity };
    for (let k = 2; k < e.line.length; k += 2) {
      const ax = e.line[k - 2] as number;
      const ay = e.line[k - 1] as number;
      const bx = e.line[k] as number;
      const by = e.line[k + 1] as number;
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      const px = ax + dx * t;
      const py = ay + dy * t;
      const d = Math.hypot(x - px, y - py);
      if (d < best.offset) {
        best = { edge: i, along: (cum[k / 2 - 1] as number) + t * Math.sqrt(l2), x: px, y: py, offset: d };
      }
    }
    return best;
  }

  /** The part of an edge's polyline between two distances along it, in the direction a -> b. */
  subLine(edge: number, a: number, b: number): number[] {
    const e = this.edges[edge] as AreaEdge;
    const cum = this.cumulative[edge] as Float64Array;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const at = (d: number): [number, number] => {
      let k = 1;
      while (k < cum.length - 1 && (cum[k] as number) < d) k++;
      const d0 = cum[k - 1] as number;
      const d1 = cum[k] as number;
      const t = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
      return [
        (e.line[2 * k - 2] as number) + t * ((e.line[2 * k] as number) - (e.line[2 * k - 2] as number)),
        (e.line[2 * k - 1] as number) + t * ((e.line[2 * k + 1] as number) - (e.line[2 * k - 1] as number)),
      ];
    };
    const out: number[] = [...at(lo)];
    for (let k = 0; k < cum.length; k++) {
      const c = cum[k] as number;
      if (c > lo && c < hi) out.push(e.line[2 * k] as number, e.line[2 * k + 1] as number);
    }
    out.push(...at(hi));
    if (a > b) {
      const rev: number[] = [];
      for (let i = out.length - 2; i >= 0; i -= 2) rev.push(out[i] as number, out[i + 1] as number);
      return rev;
    }
    return out;
  }
}

const cellKey = (gx: number, gy: number): number => (gx + 32768) * 65536 + (gy + 32768);

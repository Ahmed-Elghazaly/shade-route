/**
 * Shade-aware walking routes.
 *
 * The cost of walking a stretch is its shaded metres plus `sunPenalty` times
 * its sunny metres. A penalty of 1 gives the shortest route; a penalty of 4
 * says a metre in the sun is as bad as four in the shade, so a detour of up to
 * three shaded metres is worth it to avoid one sunny metre.
 *
 * Shade depends on when you get there: the search is an A* over the walking
 * graph in which each street is costed with the sun as it will be when the
 * walker reaches the middle of it, at the walker's speed, rounded to the
 * minute. The chosen route is then re-measured exactly, in stretches of at most
 * {@link EVAL_STEP} metres, each with the sun at the instant it is walked.
 */
import type { AreaEdge } from '../area/types.ts';
import { mergeIntervals, type Intervals } from '../shade/intervals.ts';
import type { ShadeEngine } from '../shade/engine.ts';
import { MinHeap } from './heap.ts';
import type { Snap, WalkGraph } from './graph.ts';

/** Average walking speed, metres per second (about 4.7 km/h, a common planning value). */
export const DEFAULT_SPEED = 1.3;

/** Longest stretch measured with a single sun position when a route is re-measured. */
export const EVAL_STEP = 15;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface PlanRequest {
  readonly from: Point;
  readonly to: Point;
  /** Departure instant, ms since the Unix epoch. */
  readonly departMs: number;
  /** How many shaded metres one sunny metre is worth; 1 = shortest route. */
  readonly sunPenalty: number;
  /** Walking speed, metres per second. */
  readonly speed?: number;
}

/** A piece of one edge, walked from distance `a` to distance `b` along it. */
export interface Leg {
  readonly edge: number;
  readonly a: number;
  readonly b: number;
}

export interface RouteMeasure {
  readonly length: number;
  readonly shaded: number;
  /** Shade from buildings with tagged heights only (a lower bound that does not rely on estimates). */
  readonly tagged: number;
  readonly durationS: number;
  /** Shaded stretches, as distances from the start. */
  readonly stretches: Intervals;
}

export interface Route extends RouteMeasure {
  readonly legs: Leg[];
  /** The whole route as one polyline. */
  readonly line: number[];
  readonly start: Snap;
  readonly end: Snap;
  /** Street names along the way, in order, without repeats. */
  readonly streets: string[];
}

export class Planner {
  /** Shaded metres of each whole edge, cached per minute: key minute*edges + edge. */
  private readonly cache = new Map<number, number>();

  readonly graph: WalkGraph;
  readonly engine: ShadeEngine;

  constructor(graph: WalkGraph, engine: ShadeEngine) {
    this.graph = graph;
    this.engine = engine;
  }

  /** Shaded length of a whole edge with the sun as it is at `timeMs`, rounded to the minute. */
  edgeShade(edge: number, timeMs: number): number {
    const minute = Math.round(timeMs / 60_000);
    const key = minute * this.graph.edges.length + edge;
    let v = this.cache.get(key);
    if (v === undefined) {
      const e = this.graph.edges[edge] as AreaEdge;
      v = this.engine.lineShade(e.line, this.engine.sunAt(minute * 60_000), e.covered === true).shaded;
      if (this.cache.size > 2_000_000) this.cache.clear();
      this.cache.set(key, v);
    }
    return v;
  }

  private pieceShade(edge: number, a: number, b: number, timeMs: number): number {
    const e = this.graph.edges[edge] as AreaEdge;
    const minute = Math.round(timeMs / 60_000);
    return this.engine.lineShade(
      this.graph.subLine(edge, a, b),
      this.engine.sunAt(minute * 60_000),
      e.covered === true,
    ).shaded;
  }

  /** Best route for a request, or undefined if either end can't be placed on the network. */
  plan(req: PlanRequest): Route | undefined {
    const g = this.graph;
    const start = g.snap(req.from.x, req.from.y);
    const end = g.snap(req.to.x, req.to.y);
    if (!start || !end) return undefined;
    const speed = req.speed ?? DEFAULT_SPEED;
    const lam = Math.max(1, req.sunPenalty);
    const n = g.nodeCount;
    const target = n; // virtual node for the destination point
    const cost = new Float64Array(n + 1).fill(Infinity);
    const dist = new Float64Array(n + 1).fill(Infinity);
    const done = new Uint8Array(n + 1);
    // How each node was reached: edge index and direction, or -1 for a start piece.
    const viaEdge = new Int32Array(n + 1).fill(-2);
    const viaFrom = new Int32Array(n + 1).fill(-1);
    const heap = new MinHeap();
    const ex = end.x;
    const ey = end.y;
    const h = (node: number): number =>
      node === target ? 0 : Math.hypot((g.nodeX[node] as number) - ex, (g.nodeY[node] as number) - ey);

    const pieceCost = (edge: number, a: number, b: number, d0: number): number => {
      const len = Math.abs(b - a);
      if (len === 0) return 0;
      if (lam === 1) return len;
      const shaded = this.pieceShade(edge, a, b, req.departMs + ((d0 + len / 2) / speed) * 1000);
      return shaded + lam * (len - shaded);
    };
    const relax = (node: number, c: number, d: number, edge: number, from: number): void => {
      if (c < (cost[node] as number) - 1e-9) {
        cost[node] = c;
        dist[node] = d;
        viaEdge[node] = edge;
        viaFrom[node] = from;
        heap.push(node, c + h(node));
      }
    };

    const se = g.edges[start.edge] as AreaEdge;
    const sLen = g.lengths[start.edge] as number;
    relax(se.from, pieceCost(start.edge, start.along, 0, 0), start.along, -1, -1);
    relax(se.to, pieceCost(start.edge, start.along, sLen, 0), sLen - start.along, -1, -1);
    if (start.edge === end.edge) {
      relax(
        target,
        pieceCost(start.edge, start.along, end.along, 0),
        Math.abs(end.along - start.along),
        -1,
        -1,
      );
    }
    const te = g.edges[end.edge] as AreaEdge;
    const tLen = g.lengths[end.edge] as number;

    while (heap.size > 0) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      if (u === target) break;
      const cu = cost[u] as number;
      const du = dist[u] as number;
      if (u === te.from) relax(target, cu + pieceCost(end.edge, 0, end.along, du), du + end.along, -3, u);
      if (u === te.to)
        relax(target, cu + pieceCost(end.edge, tLen, end.along, du), du + tLen - end.along, -3, u);
      for (let k = g.adjStart[u] as number; k < (g.adjStart[u + 1] as number); k++) {
        const edge = g.adjEdge[k] as number;
        const e = g.edges[edge] as AreaEdge;
        const v = (g.adjDir[k] as number) > 0 ? e.to : e.from;
        if (done[v]) continue;
        const len = g.lengths[edge] as number;
        let c = len;
        if (lam !== 1) {
          const shaded = this.edgeShade(edge, req.departMs + ((du + len / 2) / speed) * 1000);
          c = shaded + lam * (len - shaded);
        }
        relax(v, cu + c, du + len, edge, u);
      }
    }
    if (!Number.isFinite(cost[target])) return undefined;

    // Walk back from the destination.
    const legs: Leg[] = [];
    let node: number;
    if (viaEdge[target] === -1) {
      legs.push({ edge: start.edge, a: start.along, b: end.along });
    } else {
      const last = viaFrom[target] as number;
      legs.push({ edge: end.edge, a: last === te.from ? 0 : tLen, b: end.along });
      node = last;
      while (viaEdge[node] !== -1) {
        const edge = viaEdge[node] as number;
        const prev = viaFrom[node] as number;
        const e = g.edges[edge] as AreaEdge;
        const len = g.lengths[edge] as number;
        const forward = e.from === prev && e.to === node;
        legs.push({ edge, a: forward ? 0 : len, b: forward ? len : 0 });
        node = prev;
      }
      legs.push({ edge: start.edge, a: start.along, b: node === se.from ? 0 : sLen });
    }
    legs.reverse();
    const kept = legs.filter((l) => Math.abs(l.b - l.a) > 1e-9);
    return this.describe(kept, start, end, req.departMs, speed);
  }

  /** Geometry, street names and an exact shade measurement for a list of legs. */
  describe(legs: Leg[], start: Snap, end: Snap, departMs: number, speed = DEFAULT_SPEED): Route {
    const line: number[] = [];
    const streets: string[] = [];
    for (const leg of legs) {
      const sub = this.graph.subLine(leg.edge, leg.a, leg.b);
      const startAt =
        line.length >= 2 && line[line.length - 2] === sub[0] && line[line.length - 1] === sub[1] ? 2 : 0;
      for (let i = startAt; i < sub.length; i++) line.push(sub[i] as number);
      const name = this.graph.edges[leg.edge]?.name;
      if (name && streets[streets.length - 1] !== name) streets.push(name);
    }
    if (line.length === 0) line.push(start.x, start.y, end.x, end.y);
    return { legs, line, start, end, streets, ...this.measure(legs, departMs, speed) };
  }

  /**
   * Exact shade along legs leaving at `departMs`: every stretch of at most
   * {@link EVAL_STEP} metres is measured with the sun where it is at the moment
   * the walker is in the middle of that stretch.
   */
  measure(legs: readonly Leg[], departMs: number, speed = DEFAULT_SPEED): RouteMeasure {
    let pos = 0;
    let shaded = 0;
    let tagged = 0;
    const stretches: number[] = [];
    for (const leg of legs) {
      const len = Math.abs(leg.b - leg.a);
      const steps = Math.max(1, Math.ceil(len / EVAL_STEP));
      const covered = this.graph.edges[leg.edge]?.covered === true;
      for (let s = 0; s < steps; s++) {
        const a = leg.a + ((leg.b - leg.a) * s) / steps;
        const b = leg.a + ((leg.b - leg.a) * (s + 1)) / steps;
        const piece = Math.abs(b - a);
        const t = departMs + ((pos + piece / 2) / speed) * 1000;
        const r = this.engine.lineShade(
          this.graph.subLine(leg.edge, a, b),
          this.engine.sunAt(Math.round(t)),
          covered,
        );
        shaded += r.shaded;
        tagged += r.tagged;
        for (const v of r.stretches) stretches.push(pos + v);
        pos += piece;
      }
    }
    return {
      length: pos,
      shaded,
      tagged,
      durationS: pos / speed,
      stretches: mergeIntervals(stretches, 1e-6),
    };
  }
}

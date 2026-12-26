import { describe, expect, it } from 'vitest';

import helsinki from '../src/data/helsinki.json' with { type: 'json' };
import type { AreaData } from '../src/area/types.ts';
import { Session } from '../src/engine/session.ts';
import { WalkGraph } from '../src/route/graph.ts';
import { MinHeap } from '../src/route/heap.ts';
import { Planner } from '../src/route/planner.ts';
import { ShadeEngine } from '../src/shade/engine.ts';
import type { Sun } from '../src/shade/shadows.ts';
import { zonedToInstant } from '../src/sun/day.ts';
import { rng } from './helpers.ts';

const area = helsinki as unknown as AreaData;
const graph = new WalkGraph(area);
const july = zonedToInstant({ year: 2026, month: 7, day: 15, hour: 14, minute: 0 }, 'Europe/Helsinki');

/** A shade engine whose sun stands still, so costs don't depend on time and plain Dijkstra is the reference. */
class FixedSunEngine extends ShadeEngine {
  fixed: Sun = { azimuth: 200, elevation: 40 };
  override sunAt(): Sun {
    return this.fixed;
  }
}

/** Textbook Dijkstra between two network nodes with a per-edge cost. */
function dijkstra(from: number, to: number, cost: (edge: number) => number): number {
  const dist = new Float64Array(graph.nodeCount).fill(Infinity);
  dist[from] = 0;
  const heap = new MinHeap();
  heap.push(from, 0);
  const done = new Uint8Array(graph.nodeCount);
  while (heap.size > 0) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === to) return dist[u] as number;
    for (let k = graph.adjStart[u] as number; k < (graph.adjStart[u + 1] as number); k++) {
      const e = graph.adjEdge[k] as number;
      const edge = graph.edges[e];
      if (!edge) continue;
      const v = (graph.adjDir[k] as number) > 0 ? edge.to : edge.from;
      const c = (dist[u] as number) + cost(e);
      if (c < (dist[v] as number)) {
        dist[v] = c;
        heap.push(v, c);
      }
    }
  }
  return Infinity;
}

const nodePoint = (n: number): { x: number; y: number } => ({
  x: graph.nodeX[n] as number,
  y: graph.nodeY[n] as number,
});

describe('min-heap', () => {
  it('pops in priority order', () => {
    const h = new MinHeap();
    const r = rng(1);
    const vals = Array.from({ length: 200 }, () => r());
    vals.forEach((v, i) => {
      h.push(i, v);
    });
    let last = -Infinity;
    while (h.size > 0) {
      const i = h.pop();
      expect(vals[i]).toBeGreaterThanOrEqual(last);
      last = vals[i] as number;
    }
    expect(() => h.pop()).toThrow();
  });
});

describe('walk graph', () => {
  it('snaps a point to the nearest place on the network', () => {
    const e = graph.edges[100];
    if (!e) throw new Error('no edge');
    const mx = ((e.line[0] as number) + (e.line[2] as number)) / 2;
    const my = ((e.line[1] as number) + (e.line[3] as number)) / 2;
    const s = graph.snap(mx + 0.3, my);
    expect(s?.offset).toBeLessThan(0.31);
    // Brute force over every edge agrees.
    let best = Infinity;
    for (let i = 0; i < graph.edges.length; i++)
      best = Math.min(best, graph.snapToEdge(i, mx + 0.3, my).offset);
    expect(s?.offset).toBeCloseTo(best, 9);
  });

  it('cuts a piece out of an edge in either direction', () => {
    const i = graph.edges.findIndex((e) => e.line.length >= 8);
    const len = graph.lengths[i] as number;
    const fwd = graph.subLine(i, len * 0.2, len * 0.7);
    const back = graph.subLine(i, len * 0.7, len * 0.2);
    let l = 0;
    for (let k = 2; k < fwd.length; k += 2) {
      l += Math.hypot(
        (fwd[k] as number) - (fwd[k - 2] as number),
        (fwd[k + 1] as number) - (fwd[k - 1] as number),
      );
    }
    expect(l).toBeCloseTo(len * 0.5, 6);
    expect(back.slice(0, 2)).toEqual(fwd.slice(-2));
  });
});

describe('route planner', () => {
  it('with no sun penalty, finds the shortest path (checked against Dijkstra on 40 random pairs)', () => {
    const planner = new Planner(graph, new ShadeEngine(area));
    const r = rng(11);
    for (let k = 0; k < 40; k++) {
      const a = Math.floor(r() * graph.nodeCount);
      const b = Math.floor(r() * graph.nodeCount);
      if (a === b) continue;
      const route = planner.plan({ from: nodePoint(a), to: nodePoint(b), departMs: july, sunPenalty: 1 });
      expect(route?.length).toBeCloseTo(
        dijkstra(a, b, (e) => graph.lengths[e] as number),
        6,
      );
    }
  });

  it('with a still sun, finds the cheapest shade-weighted path exactly', () => {
    const engine = new FixedSunEngine(area);
    const planner = new Planner(graph, engine);
    const r = rng(5);
    for (const lam of [2, 4, 10]) {
      for (let k = 0; k < 12; k++) {
        const a = Math.floor(r() * graph.nodeCount);
        const b = Math.floor(r() * graph.nodeCount);
        if (a === b) continue;
        const cost = (e: number): number => {
          const len = graph.lengths[e] as number;
          const sh = planner.edgeShade(e, july);
          return sh + lam * (len - sh);
        };
        const route = planner.plan({ from: nodePoint(a), to: nodePoint(b), departMs: july, sunPenalty: lam });
        if (!route) throw new Error('no route');
        const routeCost = route.shaded + lam * (route.length - route.shaded);
        expect(routeCost).toBeCloseTo(dijkstra(a, b, cost), 3);
      }
    }
  });

  it('trades distance for shade monotonically as the penalty grows', () => {
    const planner = new Planner(graph, new FixedSunEngine(area));
    const [p0, p1] = area.places;
    if (!p0 || !p1) throw new Error('no places');
    let lastLen = 0;
    let lastSun = Infinity;
    for (const lam of [1, 1.5, 2, 3, 4, 6, 10, 25]) {
      const route = planner.plan({ from: p0, to: p1, departMs: july, sunPenalty: lam });
      if (!route) throw new Error('no route');
      expect(route.length).toBeGreaterThanOrEqual(lastLen - 1e-6);
      expect(route.length - route.shaded).toBeLessThanOrEqual(lastSun + 1e-6);
      lastLen = route.length;
      lastSun = route.length - route.shaded;
    }
  });

  it('measures a route exactly: shaded stretches add up, tagged shade is a part of all shade', () => {
    const planner = new Planner(graph, new ShadeEngine(area));
    const [p0, p1] = area.places;
    if (!p0 || !p1) throw new Error('no places');
    const route = planner.plan({ from: p0, to: p1, departMs: july, sunPenalty: 4 });
    if (!route) throw new Error('no route');
    let sum = 0;
    for (let i = 0; i < route.stretches.length; i += 2)
      sum += (route.stretches[i + 1] as number) - (route.stretches[i] as number);
    expect(sum).toBeCloseTo(route.shaded, 6);
    expect(route.tagged).toBeLessThanOrEqual(route.shaded + 1e-6);
    expect(route.durationS).toBeCloseTo(route.length / 1.3, 6);
    expect(route.streets.length).toBeGreaterThan(0);
    // The polyline is as long as the measured length.
    let l = 0;
    for (let k = 2; k < route.line.length; k += 2) {
      l += Math.hypot(
        (route.line[k] as number) - (route.line[k - 2] as number),
        (route.line[k + 1] as number) - (route.line[k - 1] as number),
      );
    }
    expect(l).toBeCloseTo(route.length, 3);
  });

  it('puts the whole walk in shade at night and handles both ends on one street', () => {
    const planner = new Planner(graph, new ShadeEngine(area));
    const night = zonedToInstant({ year: 2026, month: 12, day: 15, hour: 22, minute: 0 }, 'Europe/Helsinki');
    const [p0, p1] = area.places;
    if (!p0 || !p1) throw new Error('no places');
    const r = planner.plan({ from: p0, to: p1, departMs: night, sunPenalty: 10 });
    expect(r?.shaded).toBeCloseTo(r?.length ?? -1, 6);
    const e = graph.edges.findIndex((x) => (graph.lengths[graph.edges.indexOf(x)] as number) > 60);
    const line = graph.subLine(e, 10, 50);
    const same = planner.plan({
      from: { x: line[0] as number, y: line[1] as number },
      to: { x: line[line.length - 2] as number, y: line[line.length - 1] as number },
      departMs: july,
      sunPenalty: 1,
    });
    expect(same?.length).toBeLessThanOrEqual(40 + 1e-6);
  });

  it('counts a covered passage as shade at any hour', () => {
    const planner = new Planner(graph, new ShadeEngine(area));
    const covered = area.edges.findIndex((e) => e.covered === true);
    expect(covered).toBeGreaterThanOrEqual(0);
    const len = graph.lengths[covered] as number;
    expect(planner.edgeShade(covered, july)).toBeCloseTo(len, 9);
  });
});

describe('session', () => {
  it('plans a pair and profiles the day', () => {
    const s = new Session(area);
    const [p0, p1] = area.places;
    if (!p0 || !p1) throw new Error('no places');
    const q = { from: p0, to: p1, departMs: july, sunPenalty: 4, speed: 1.3 };
    const pair = s.plan(q);
    if (!pair) throw new Error('no pair');
    expect(pair.shade.shaded / pair.shade.length).toBeGreaterThanOrEqual(
      pair.shortest.shaded / pair.shortest.length,
    );
    const pt = s.profilePoint(q, pair, july);
    expect(pt.shadeRoute).toBeCloseTo(pair.shade.shaded / pair.shade.length, 9);
    expect(pt.best).toBeCloseTo(pt.shadeRoute, 9);
    const short = s.plan({ ...q, sunPenalty: 1 });
    expect(short?.shade).toBe(short?.shortest);
  });
});

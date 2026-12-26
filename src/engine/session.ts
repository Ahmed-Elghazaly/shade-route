/**
 * Everything computed for one area, shared by the Web Worker and the
 * in-page fallback: plan a pair of routes, and profile them through a day.
 */
import type { AreaData } from '../area/types.ts';
import { WalkGraph } from '../route/graph.ts';
import { Planner, type Point, type Route } from '../route/planner.ts';
import { ShadeEngine } from '../shade/engine.ts';

export interface PlanQuery {
  readonly from: Point;
  readonly to: Point;
  readonly departMs: number;
  readonly sunPenalty: number;
  readonly speed: number;
}

export interface RoutePair {
  /** The route that trades distance for shade at the chosen penalty. */
  readonly shade: Route;
  /** The shortest route. */
  readonly shortest: Route;
}

export interface ProfilePoint {
  readonly departMs: number;
  /** Shade fraction of the planned shade route if you left at this time instead. */
  readonly shadeRoute: number;
  /** Shade fraction of the shortest route at this time. */
  readonly shortest: number;
  /** Shade fraction of the best route planned afresh for this departure time. */
  readonly best: number;
  /** Length of that best route, metres. */
  readonly bestLength: number;
}

export class Session {
  readonly area: AreaData;
  readonly engine: ShadeEngine;
  readonly graph: WalkGraph;
  readonly planner: Planner;

  constructor(area: AreaData) {
    this.area = area;
    this.engine = new ShadeEngine(area);
    this.graph = new WalkGraph(area);
    this.planner = new Planner(this.graph, this.engine);
  }

  plan(q: PlanQuery): RoutePair | undefined {
    const shortest = this.planner.plan({ ...q, sunPenalty: 1 });
    if (!shortest) return undefined;
    const shade = q.sunPenalty > 1 ? this.planner.plan(q) : shortest;
    if (!shade) return undefined;
    return { shade, shortest };
  }

  /** One departure time of a day profile. */
  profilePoint(q: PlanQuery, pair: RoutePair, departMs: number): ProfilePoint {
    const frac = (m: { shaded: number; length: number }): number => (m.length > 0 ? m.shaded / m.length : 0);
    const shadeRoute = frac(this.planner.measure(pair.shade.legs, departMs, q.speed));
    const shortest = frac(this.planner.measure(pair.shortest.legs, departMs, q.speed));
    const best = this.planner.plan({ ...q, departMs }) ?? pair.shade;
    return { departMs, shadeRoute, shortest, best: frac(best), bestLength: best.length };
  }
}

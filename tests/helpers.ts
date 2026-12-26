import type { AreaBuilding } from '../src/area/types.ts';

/** Deterministic pseudo-random numbers (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An axis-aligned box building, anticlockwise. */
export function box(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  height: number,
  minHeight = 0,
  source: AreaBuilding['source'] = 'height',
): AreaBuilding {
  return { osm: 'w1', rings: [[x0, y0, x1, y0, x1, y1, x0, y1]], height, minHeight, source };
}

import { describe, expect, it } from 'vitest';

import helsinki from '../src/data/helsinki.json' with { type: 'json' };
import type { AreaData } from '../src/area/types.ts';
import { intervalsContain, intervalsLength } from '../src/shade/intervals.ts';
import {
  clipSegmentConvex,
  segmentInsidePolygon,
  SHADE_HEIGHT,
  ShadowSet,
  WALL_NUDGE,
} from '../src/shade/shadows.ts';
import { box, rng } from './helpers.ts';

const area = helsinki as unknown as AreaData;

describe('shadow of a single box', () => {
  // A 10 m x 10 m tower, 21.5 m tall, with the sun due south at 45 degrees.
  // The shadow at head height (1.5 m) reaches 20 m north of the tower's north face.
  const tower = box(0, 0, 10, 10, SHADE_HEIGHT + 20);
  const set = new ShadowSet([tower], { azimuth: 180, elevation: 45 });

  it('reaches exactly (height - head height) / tan(elevation) beyond the building', () => {
    const sh = set.segmentShade(5, 10, 5, 40); // walking north from the north face
    expect(sh.all).toHaveLength(2);
    expect(sh.all[0]).toBeCloseTo(0, 12);
    expect((sh.all[1] as number) * 30).toBeCloseTo(20 + WALL_NUDGE, 9);
  });

  it('is exactly as wide as the building and nothing falls south of it', () => {
    const across = set.segmentShade(-20, 20, 30, 20);
    expect(intervalsLength(across.all) * 50).toBeCloseTo(10, 9);
    // A walker on the sunny (south) face is in sun; on the north face, in shade.
    expect(set.rayBlocker(5, 0)).toBe(-1);
    expect(set.rayBlocker(5, 10)).toBe(0);
    expect(intervalsLength(set.segmentShade(0, 0, 10, 0).all)).toBe(0);
    expect(intervalsLength(set.segmentShade(0, 10, 10, 10).all)).toBeCloseTo(1, 12);
    expect(set.segmentShade(-20, -5, 30, -5).all).toEqual([]);
  });

  it('shifts sideways with the azimuth', () => {
    // Sun from the south-west (225): the shadow falls north-east.
    const sw = new ShadowSet([tower], { azimuth: 225, elevation: 45 });
    // 20 m of shadow length along the diagonal -> offset of 20/sqrt(2) in x and y.
    const d = 20 / Math.SQRT2;
    expect(sw.rayBlocker(10 + d - 0.01, 10 + d - 0.01)).toBe(0);
    expect(sw.rayBlocker(10 + d + 0.01, 10 + d + 0.01)).toBe(-1);
  });

  it('lets light under a raised canopy', () => {
    // Canopy from 3 m to 4 m: at 45 degrees its shadow on the head plane starts 1.5 m
    // north of the canopy's north edge and ends 2.5 m beyond it.
    const canopy = box(0, 0, 10, 10, 4, 3, 'type');
    const s = new ShadowSet([canopy], { azimuth: 180, elevation: 45 });
    const iv = s.segmentShade(5, -5, 5, 20).all;
    expect((iv[0] as number) * 25 - 5).toBeCloseTo(1.5 + WALL_NUDGE, 9);
    expect((iv[iv.length - 1] as number) * 25 - 5).toBeCloseTo(12.5 + WALL_NUDGE, 9);
    expect(s.segmentShade(5, -5, 5, 20).tagged).toEqual([]);
  });

  it('casts no shadow from walls lower than the head, and everything is shaded at night', () => {
    const wall = box(0, 0, 10, 1, 1.2);
    expect(new ShadowSet([wall], { azimuth: 180, elevation: 10 }).segmentShade(5, 1, 5, 30).all).toEqual([]);
    const night = new ShadowSet([wall], { azimuth: 0, elevation: -5 });
    expect(night.night).toBe(true);
    expect(night.segmentShade(0, 0, 1, 1).all).toEqual([0, 1]);
    expect(night.rayBlocker(3, 3)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('segment clipping primitives', () => {
  it('clips against a convex quad in either orientation', () => {
    const ccw = [0, 0, 2, 0, 2, 2, 0, 2];
    const cw = [0, 0, 0, 2, 2, 2, 2, 0];
    for (const q of [ccw, cw]) {
      const iv = clipSegmentConvex(-1, 1, 3, 1, q);
      expect(iv[0]).toBeCloseTo(0.25, 12);
      expect(iv[1]).toBeCloseTo(0.75, 12);
      expect(clipSegmentConvex(-1, 3, 3, 3, q)).toEqual([]);
    }
    expect(clipSegmentConvex(0, 0, 1, 1, [0, 0, 1, 0, 2, 0, 3, 0])).toEqual([]);
  });

  it('finds the inside of a polygon with a hole', () => {
    const outer = [0, 0, 10, 0, 10, 10, 0, 10];
    const hole = [3, 3, 3, 7, 7, 7, 7, 3];
    const iv = segmentInsidePolygon(-5, 5, 15, 5, [outer, hole]);
    expect(iv.map((t) => t * 20 - 5)).toEqual([0, 3, 7, 10].map((v) => expect.closeTo(v, 9) as number));
  });
});

describe('real buildings of central Helsinki', () => {
  const r = rng(7);
  const suns = [
    { azimuth: 120, elevation: 25 },
    { azimuth: 180, elevation: 52 },
    { azimuth: 250, elevation: 12 },
    { azimuth: 75, elevation: 6 },
  ];
  for (const sun of suns) {
    it(`swept shadows agree with ray casting at 2000 random path points (sun ${sun.azimuth}/${sun.elevation})`, () => {
      const set = new ShadowSet(area.buildings, sun);
      let mismatches = 0;
      let shaded = 0;
      for (let k = 0; k < 2000; k++) {
        const e = area.edges[Math.floor(r() * area.edges.length)];
        if (!e) continue;
        const seg = Math.floor(r() * (e.line.length / 2 - 1));
        const ax = e.line[2 * seg] as number;
        const ay = e.line[2 * seg + 1] as number;
        const bx = e.line[2 * seg + 2] as number;
        const by = e.line[2 * seg + 3] as number;
        const t = r();
        const swept = intervalsContain(set.segmentShade(ax, ay, bx, by).all, t);
        const ray = set.rayBlocker(ax + (bx - ax) * t, ay + (by - ay) * t) >= 0;
        if (swept !== ray) mismatches++;
        if (ray) shaded++;
      }
      // Points exactly on a shadow edge may differ by rounding; real disagreements would be many.
      expect(mismatches).toBeLessThanOrEqual(1);
      expect(shaded).toBeGreaterThan(100);
    });
  }
});

describe('the two shade paths agree', () => {
  it('whole-area shadow set and per-street casters give the same shade on 500 streets', async () => {
    const { ShadeEngine } = await import('../src/shade/engine.ts');
    const engine = new ShadeEngine(area);
    const sun = { azimuth: 140, elevation: 33 };
    const set = new ShadowSet(area.buildings, sun);
    const r = rng(99);
    for (let k = 0; k < 500; k++) {
      const e = area.edges[Math.floor(r() * area.edges.length)];
      if (!e) continue;
      const a = set.polylineShade(e.line);
      const b = engine.lineShade(e.line, sun);
      expect(b.length).toBeCloseTo(a.length, 9);
      expect(b.shaded).toBeCloseTo(a.shaded, 6);
      expect(b.tagged).toBeCloseTo(a.tagged, 6);
      expect(b.stretches.length).toBe(a.stretches.length);
    }
  });
});

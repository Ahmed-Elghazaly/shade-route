import { describe, expect, it } from 'vitest';

import { ecefToGeodetic, geodeticToEcef, LocalFrame, localDistance } from '../src/geo/enu.ts';
import {
  bboxOf,
  interiorPoint,
  orientPolygon,
  pointInPolygon,
  polygonArea,
  ringArea2,
  ringCentroid,
} from '../src/geo/polygon.ts';
import { clipIntervals, intervalsContain, intervalsLength, mergeIntervals } from '../src/shade/intervals.ts';
import { rng } from './helpers.ts';

describe('local East-North-Up frame', () => {
  const frame = new LocalFrame({ lat: 30.0444, lon: 31.2357 });

  it('round-trips to well under a millimetre over several kilometres', () => {
    const r = rng(3);
    for (let i = 0; i < 200; i++) {
      const x = (r() - 0.5) * 6000;
      const y = (r() - 0.5) * 6000;
      const ll = frame.toLatLon(x, y);
      const [bx, by] = frame.toLocal(ll.lat, ll.lon);
      expect(Math.hypot(bx - x, by - y)).toBeLessThan(1e-4);
    }
  });

  it('measures a kilometre north as the meridian arc does', () => {
    // Meridional radius of curvature of WGS 84 at 30.0444 N.
    const a = 6378137;
    const e2 = 0.00669437999014;
    const phi = (30.0444 * Math.PI) / 180;
    const m = (a * (1 - e2)) / (1 - e2 * Math.sin(phi) ** 2) ** 1.5;
    const dLat = (1000 / m) * (180 / Math.PI);
    const [x, y] = frame.toLocal(30.0444 + dLat, 31.2357);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(1000, 1);
    expect(
      localDistance(frame, { lat: 30.0444, lon: 31.2357 }, { lat: 30.0444 + dLat, lon: 31.2357 }),
    ).toBeCloseTo(1000, 1);
  });

  it('converts to and from Earth-centred coordinates', () => {
    const [x, y, z] = geodeticToEcef(45, 90, 1000);
    const back = ecefToGeodetic(x, y, z);
    expect(back.lat).toBeCloseTo(45, 10);
    expect(back.lon).toBeCloseTo(90, 10);
    expect(back.h).toBeCloseTo(1000, 5);
  });
});

describe('polygons', () => {
  const sq = [0, 0, 4, 0, 4, 4, 0, 4];
  const hole = [1, 1, 1, 3, 3, 3, 3, 1];

  it('computes areas, orientation, boxes and containment', () => {
    expect(ringArea2(sq)).toBe(32);
    expect(polygonArea([sq, hole])).toBe(12);
    const o = orientPolygon([[...sq].reverse(), hole]);
    expect(ringArea2(o[0] as number[])).toBeGreaterThan(0);
    expect(ringArea2(o[1] as number[])).toBeLessThan(0);
    expect(bboxOf([sq])).toEqual([0, 0, 4, 4]);
    expect(pointInPolygon(0.5, 0.5, [sq, hole])).toBe(true);
    expect(pointInPolygon(2, 2, [sq, hole])).toBe(false);
    expect(ringCentroid(sq)).toEqual([2, 2]);
    expect(ringCentroid([0, 0, 1, 1, 2, 2])).toEqual([1, 1]); // degenerate: vertex mean
  });

  it('finds an interior point even when the centroid falls in a hole or outside', () => {
    const [x, y] = interiorPoint([sq, hole]);
    expect(pointInPolygon(x, y, [sq, hole])).toBe(true);
    const ell = [0, 0, 10, 0, 10, 1, 1, 1, 1, 10, 0, 10];
    const [ex, ey] = interiorPoint([ell]);
    expect(pointInPolygon(ex, ey, [ell])).toBe(true);
  });
});

describe('interval sets', () => {
  it('merges, measures, clips and tests membership', () => {
    const iv = mergeIntervals([0.5, 0.7, 0.1, 0.3, 0.25, 0.4, 0.9, 0.9]);
    expect(iv).toEqual([0.1, 0.4, 0.5, 0.7]);
    expect(intervalsLength(iv)).toBeCloseTo(0.5, 12);
    expect(clipIntervals(iv, 0.2, 0.6)).toEqual([0.2, 0.4, 0.5, 0.6]);
    expect(intervalsContain(iv, 0.35)).toBe(true);
    expect(intervalsContain(iv, 0.45)).toBe(false);
    expect(intervalsContain(iv, 0.05)).toBe(false);
    expect(mergeIntervals([])).toEqual([]);
  });
});

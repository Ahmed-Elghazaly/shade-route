import { describe, expect, it } from 'vitest';

import {
  clock,
  distance,
  duration,
  isoDate,
  minutes,
  parseIsoDate,
  percent,
  signedDistance,
} from '../src/app/format.ts';
import { formatState, parseState } from '../src/app/state.ts';
import { compassPoint } from '../src/render/SunDial.ts';
import { boxAround, overpassQuery } from '../src/app/importArea.ts';

describe('formatting', () => {
  it('formats what the page shows', () => {
    expect(clock(Date.UTC(2026, 6, 15, 11, 5), 'Europe/Helsinki')).toBe('14:05');
    expect(distance(980.4)).toBe('980 m');
    expect(distance(1240)).toBe('1.24 km');
    expect(duration(754)).toBe('13 min');
    expect(duration(3900)).toBe('1 h 05 min');
    expect(minutes(144)).toBe('2.4 min');
    expect(minutes(1)).toBe('0 min');
    expect(minutes(900)).toBe('15 min');
    expect(percent(0.806)).toBe('81%');
    expect(signedDistance(11.2)).toBe('+11 m');
    expect(signedDistance(-3)).toBe('−3 m');
    expect(signedDistance(0.2)).toBe('same distance');
    expect(isoDate({ year: 2026, month: 7, day: 5 })).toBe('2026-07-05');
    expect(parseIsoDate('2026-02-30')).toBeUndefined();
    expect(parseIsoDate('2026-02-28')).toEqual({ year: 2026, month: 2, day: 28 });
    expect(parseIsoDate('July')).toBeUndefined();
    expect(compassPoint(200)).toBe('SSW');
    expect(compassPoint(-10)).toBe('N');
    expect(compassPoint(359)).toBe('N');
  });
});

describe('link state', () => {
  it('round-trips through the URL fragment', () => {
    const st = {
      area: 'helsinki',
      a: { x: -166.28, y: -76.2 },
      b: { x: 441.6, y: -455 },
      date: { year: 2026, month: 7, day: 15 },
      minute: 14 * 60 + 5,
      penalty: 4,
      speed: 1.3,
    };
    const hash = formatState(st);
    expect(hash).toBe('#area=helsinki&a=-166.3,-76.2&b=441.6,-455&d=2026-07-15&t=14:05&p=4&s=1.3');
    expect(parseState(hash, 'x')).toEqual({ ...st, a: { x: -166.3, y: -76.2 } });
  });

  it('ignores nonsense', () => {
    expect(parseState('#a=foo&t=25:00&p=0&s=9&d=2026-13-01', 'helsinki')).toEqual({ area: 'helsinki' });
  });
});

describe('downloading an area', () => {
  it('asks Overpass for buildings, paths and context inside the box', () => {
    const [w, s, e, n] = boxAround(30.0444, 31.2357, 500);
    expect(n - s).toBeCloseTo((1000 / 6371000) * (180 / Math.PI), 3);
    expect(e - w).toBeGreaterThan(n - s);
    const q = overpassQuery(s, w, n, e);
    expect(q).toContain('[out:json]');
    expect(q).toContain('way["building"]');
    expect(q).toContain('way["highway"]');
    expect(q).toContain('(._;>;);');
  });
});

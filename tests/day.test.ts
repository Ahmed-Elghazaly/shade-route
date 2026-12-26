import { describe, expect, it } from 'vitest';

import fixtures from './fixtures/pvlib-sunrise.json' with { type: 'json' };
import { sunDay, wallTime, zonedToInstant, zoneOffset } from '../src/sun/day.ts';

describe('time zones', () => {
  it('turns clock time into the right instant, with summer time', () => {
    // Helsinki is UTC+3 in July and UTC+2 in January.
    expect(zonedToInstant({ year: 2026, month: 7, day: 15, hour: 14, minute: 0 }, 'Europe/Helsinki')).toBe(
      Date.UTC(2026, 6, 15, 11, 0),
    );
    expect(zonedToInstant({ year: 2026, month: 1, day: 15, hour: 14, minute: 0 }, 'Europe/Helsinki')).toBe(
      Date.UTC(2026, 0, 15, 12, 0),
    );
    expect(zoneOffset(Date.UTC(2026, 6, 1), 'Asia/Kolkata')).toBe(5.5 * 3_600_000);
    const w = wallTime(Date.UTC(2026, 11, 31, 23, 30), 'Pacific/Auckland');
    expect([w.year, w.month, w.day, w.hour, w.minute]).toEqual([2027, 1, 1, 12, 30]);
  });

  it('handles the hour clocks skip and the hour they repeat', () => {
    // Europe/Helsinki: 29 March 2026 03:00 -> 04:00; 25 October 2026 04:00 -> 03:00.
    const gap = zonedToInstant({ year: 2026, month: 3, day: 29, hour: 3, minute: 30 }, 'Europe/Helsinki');
    expect(gap).toBe(Date.UTC(2026, 2, 29, 1, 30));
    const twice = zonedToInstant({ year: 2026, month: 10, day: 25, hour: 3, minute: 30 }, 'Europe/Helsinki');
    expect(twice).toBe(Date.UTC(2026, 9, 25, 0, 30));
  });
});

describe('sunrise and sunset', () => {
  it.each(fixtures)('match a bisection on pvlib SPA for $place on $date within 2 seconds', (f) => {
    const [y, m, d] = f.date.split('-').map(Number) as [number, number, number];
    const day = sunDay({ year: y, month: m, day: d }, f.lat, f.lon, f.timeZone);
    // Every place and date in the fixture has both a sunrise and a sunset.
    expect(Math.abs((day.sunrise ?? 0) - f.sunrise)).toBeLessThan(2000);
    expect(Math.abs((day.sunset ?? 0) - f.sunset)).toBeLessThan(2000);
    // SPA's own interpolated transit is the moment of zero hour angle; the highest
    // point differs from it by seconds as the declination drifts.
    expect(Math.abs(day.noon - f.transit)).toBeLessThan(60_000);
  });

  it("agrees with SPA's own sunrise method where that method is at its best", () => {
    for (const f of fixtures.filter(
      (x) => x.place === 'Cairo' || x.place === 'Helsinki' || x.place === 'Quito',
    )) {
      expect(Math.abs(f.sunrise - f.spaSunrise)).toBeLessThan(10_000);
      expect(Math.abs(f.sunset - f.spaSunset)).toBeLessThan(10_000);
    }
  });

  it('knows the midnight sun and the polar night', () => {
    expect(sunDay({ year: 2026, month: 6, day: 21 }, 78.22, 15.65, 'Arctic/Longyearbyen').kind).toBe(
      'polar-day',
    );
    expect(sunDay({ year: 2026, month: 12, day: 21 }, 78.22, 15.65, 'Arctic/Longyearbyen').kind).toBe(
      'polar-night',
    );
  });
});

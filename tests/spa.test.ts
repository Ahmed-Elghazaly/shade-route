import { describe, expect, it } from 'vitest';

import fixtures from './fixtures/pvlib-spa.json' with { type: 'json' };
import {
  decimalYear,
  deltaT,
  julianDay,
  julianDayFromCalendar,
  limitDegrees,
  sunDirection,
  sunPosition,
} from '../src/sun/spa.ts';

/** Smallest difference between two angles in degrees. */
const angleDiff = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

describe('NREL SPA', () => {
  it('matches the worked example in the NREL report (Table A5.1)', () => {
    // 17 October 2003, 12:30:30 local time, UTC-7, Golden, Colorado.
    const pos = sunPosition({
      timeMs: Date.UTC(2003, 9, 17, 19, 30, 30),
      latitude: 39.742476,
      longitude: -105.1786,
      elevation: 1830.14,
      pressure: 820,
      temperature: 11,
      deltaT: 67,
    });
    expect(pos.julianDay).toBeCloseTo(2452930.312847, 6);
    expect(pos.zenith).toBeCloseTo(50.11162, 5);
    expect(pos.azimuth).toBeCloseTo(194.34024, 5);
    expect(pos.declination).toBeCloseTo(-9.316179, 5);
    expect(pos.rightAscension).toBeCloseTo(202.22704, 4);
    expect(pos.hourAngle).toBeCloseTo(11.10629, 4);
    expect(pos.radiusVector).toBeCloseTo(0.9965422974, 9);
    expect(pos.equationOfTime).toBeCloseTo(14.641503, 4);
  });

  it(`agrees with pvlib's independent port to a millionth of a degree (${fixtures.cases.length} random cases)`, () => {
    let worst = 0;
    for (const c of fixtures.cases) {
      const pos = sunPosition(c);
      worst = Math.max(
        worst,
        Math.abs(pos.zenith - c.zenith),
        Math.abs(pos.elevationGeometric - c.elevationGeometric),
        angleDiff(pos.azimuth, c.azimuth),
      );
      expect(Math.abs(pos.equationOfTime - c.equationOfTime)).toBeLessThan(1e-6);
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it('computes the Julian Day the way the paper does, including the Julian calendar', () => {
    // Examples from Table A4.1 of the report.
    expect(julianDayFromCalendar(2000, 1, 1, 12)).toBe(2451545);
    expect(julianDayFromCalendar(1999, 1, 1)).toBe(2451179.5);
    expect(julianDayFromCalendar(1987, 1, 27)).toBe(2446822.5);
    expect(julianDayFromCalendar(1988, 6, 19, 12)).toBe(2447332);
    expect(julianDayFromCalendar(1600, 12, 31)).toBe(2305812.5);
    expect(julianDayFromCalendar(837, 4, 10, 7, 12)).toBeCloseTo(2026871.8, 9);
    expect(julianDayFromCalendar(-1000, 7, 12, 12)).toBe(1356001);
    expect(julianDayFromCalendar(-4712, 1, 1, 12)).toBe(0);
    for (const t of [
      Date.UTC(1999, 0, 1),
      Date.UTC(2026, 6, 15, 9, 41, 7),
      Date.UTC(1950, 1, 28, 23, 59, 59),
    ]) {
      const d = new Date(t);
      expect(julianDay(t)).toBeCloseTo(
        julianDayFromCalendar(
          d.getUTCFullYear(),
          d.getUTCMonth() + 1,
          d.getUTCDate(),
          d.getUTCHours(),
          d.getUTCMinutes(),
          d.getUTCSeconds(),
        ),
        8,
      );
    }
  });

  it('keeps Delta T close to published values', () => {
    expect(deltaT(1950)).toBeCloseTo(29.07, 1);
    expect(deltaT(1975)).toBeCloseTo(45.45, 1);
    expect(deltaT(2000)).toBeCloseTo(63.86, 1);
    expect(deltaT(2010)).toBeCloseTo(66.07, 0);
    expect(deltaT(2026.5)).toBeCloseTo(69.2, 0);
    expect(deltaT(1800)).toBeGreaterThan(-20);
    expect(deltaT(1910)).toBeGreaterThan(5);
    expect(deltaT(1930)).toBeGreaterThan(20);
    expect(decimalYear(Date.UTC(2026, 0, 1))).toBe(2026);
    expect(decimalYear(Date.UTC(2026, 6, 2, 12))).toBeCloseTo(2026.5, 2);
  });

  it('a second of Delta T moves the sun by only thousandths of a degree', () => {
    const base = { timeMs: Date.UTC(2026, 5, 21, 9), latitude: 30.05, longitude: 31.24 };
    const a = sunPosition({ ...base, deltaT: 69 });
    const b = sunPosition({ ...base, deltaT: 70 });
    expect(angleDiff(a.azimuth, b.azimuth) + Math.abs(a.elevation - b.elevation)).toBeLessThan(0.01);
  });

  it('puts the sun overhead at the subsolar point and gives a unit direction', () => {
    // Near the June solstice the sun is overhead on the Tropic of Cancer at local noon.
    let highest = 0;
    for (let m = 0; m < 30; m++) {
      const pos = sunPosition({ timeMs: Date.UTC(2026, 5, 21, 11, 50 + m), latitude: 23.43, longitude: 0 });
      highest = Math.max(highest, pos.elevation);
    }
    expect(highest).toBeGreaterThan(89.9);
    const d = sunDirection({ azimuth: 135, elevation: 30 });
    expect(Math.hypot(...d)).toBeCloseTo(1, 12);
    expect(d[0]).toBeGreaterThan(0); // south-east: east component positive
    expect(d[1]).toBeLessThan(0); // and north component negative
    expect(limitDegrees(-30)).toBe(330);
    expect(limitDegrees(725)).toBe(5);
  });
});

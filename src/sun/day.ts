/**
 * Clock time in a time zone, and the sun's day: sunrise, sunset and solar noon.
 */
import { sunPosition } from './spa.ts';

export interface WallTime {
  readonly year: number;
  readonly month: number; // 1-12
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The clock time shown in `timeZone` at an instant. */
export function wallTime(timeMs: number, timeZone: string): WallTime & { second: number } {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(timeMs))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year as number,
    month: parts.month as number,
    day: parts.day as number,
    hour: parts.hour as number,
    minute: parts.minute as number,
    second: parts.second as number,
  };
}

/** Offset of the zone from UTC at an instant, in milliseconds (positive east of Greenwich). */
export function zoneOffset(timeMs: number, timeZone: string): number {
  const w = wallTime(timeMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(timeMs / 1000) * 1000;
}

/**
 * The instant at which clocks in `timeZone` show the given time. A time that
 * a clock change skips (spring forward) maps to the instant just after the
 * gap; a time that happens twice (fall back) maps to the first of the two.
 */
export function zonedToInstant(w: WallTime, timeZone: string): number {
  const guess = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  const candidates = new Set<number>();
  for (const probe of [guess - 86_400_000, guess, guess + 86_400_000]) {
    candidates.add(guess - zoneOffset(probe, timeZone));
  }
  const matches = [...candidates].filter((t) => {
    const v = wallTime(t, timeZone);
    return (
      v.year === w.year &&
      v.month === w.month &&
      v.day === w.day &&
      v.hour === w.hour &&
      v.minute === w.minute
    );
  });
  if (matches.length > 0) return Math.min(...matches);
  // In a gap: use the offset from before the change, which lands just after it.
  return guess - zoneOffset(guess - 86_400_000, timeZone);
}

export interface SunDay {
  /** Instants of sunrise and sunset (upper limb on the horizon, standard refraction), if they happen. */
  readonly sunrise?: number;
  readonly sunset?: number;
  /** Instant the sun is highest, and how high. */
  readonly noon: number;
  readonly noonElevation: number;
  /** 'normal', or the polar cases. */
  readonly kind: 'normal' | 'polar-day' | 'polar-night';
}

/** Geometric elevation of the sun's centre at sunrise and sunset: 34' refraction plus 16' semi-diameter. */
export const SUNRISE_ELEVATION = -0.8333;

/**
 * Sunrise, solar noon and sunset during the local calendar day `date` in
 * `timeZone`, found by bisection on the full SPA elevation (so they inherit its
 * accuracy, to well under a second of time).
 */
export function sunDay(
  date: { year: number; month: number; day: number },
  lat: number,
  lon: number,
  timeZone: string,
  elevation = 0,
): SunDay {
  const t0 = zonedToInstant({ ...date, hour: 0, minute: 0 }, timeZone);
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + 1));
  const t1 = zonedToInstant(
    {
      year: next.getUTCFullYear(),
      month: next.getUTCMonth() + 1,
      day: next.getUTCDate(),
      hour: 0,
      minute: 0,
    },
    timeZone,
  );
  const geo = (t: number): number =>
    sunPosition({ timeMs: t, latitude: lat, longitude: lon, elevation }).elevationGeometric -
    SUNRISE_ELEVATION;
  const step = 10 * 60_000;
  let noon = t0;
  let best = -Infinity;
  let rise: number | undefined;
  let set: number | undefined;
  let prevT = t0;
  let prevV = geo(t0);
  // Look six hours past midnight for the sunset that ends this day's daylight
  // (in summer near the Arctic Circle it comes after midnight).
  const tEnd = t1 + 6 * 3_600_000;
  for (let t = t0 + step; prevT < tEnd; t += step) {
    const tt = Math.min(t, tEnd);
    const v = geo(tt);
    if (tt <= t1 && v + SUNRISE_ELEVATION > best) {
      best = v + SUNRISE_ELEVATION;
      noon = tt;
    }
    if (prevV < 0 && v >= 0 && rise === undefined && tt <= t1) rise = bisect(geo, prevT, tt);
    if (prevV >= 0 && v < 0 && set === undefined && (rise !== undefined || tt <= t1))
      set = bisect(geo, prevT, tt);
    if (rise !== undefined && set !== undefined && tt >= t1) break;
    prevT = tt;
    prevV = v;
  }
  // A sunset after midnight only counts when this day had a sunrise.
  if (set !== undefined && set > t1 && rise === undefined) set = undefined;
  // Refine noon with a golden-section search around the best sample.
  let a = noon - step;
  let b = noon + step;
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 40; i++) {
    const c = b - gr * (b - a);
    const d = a + gr * (b - a);
    if (geo(c) > geo(d)) b = d;
    else a = c;
  }
  noon = Math.round((a + b) / 2);
  const noonElevation = sunPosition({ timeMs: noon, latitude: lat, longitude: lon, elevation }).elevation;
  const kind =
    rise === undefined && set === undefined ? (geo(noon) > 0 ? 'polar-day' : 'polar-night') : 'normal';
  return {
    ...(rise !== undefined ? { sunrise: rise } : {}),
    ...(set !== undefined ? { sunset: set } : {}),
    noon,
    noonElevation,
    kind,
  };
}

function bisect(f: (t: number) => number, a: number, b: number): number {
  let lo = a;
  let hi = b;
  const fa = f(lo);
  for (let i = 0; i < 50 && hi - lo > 50; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0 === fa < 0) lo = mid;
    else hi = mid;
  }
  return Math.round((lo + hi) / 2);
}

import { wallTime } from '../sun/day.ts';

const pad = (n: number): string => String(n).padStart(2, '0');

/** "14:05" in a time zone. */
export function clock(timeMs: number, timeZone: string): string {
  const w = wallTime(timeMs, timeZone);
  return `${pad(w.hour)}:${pad(w.minute)}`;
}

/** "980 m" or "1.24 km". */
export function distance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
}

/** "12 min" or "1 h 05 min", from seconds. */
export function duration(s: number): string {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${pad(min % 60)} min`;
}

/** Minutes with one decimal under ten, whole minutes above. */
export function minutes(s: number): string {
  const m = s / 60;
  if (m < 0.05) return '0 min';
  return m < 10 ? `${m.toFixed(1)} min` : `${Math.round(m)} min`;
}

export function percent(f: number): string {
  return `${Math.round(f * 100)}%`;
}

/** Signed difference, "+38 m" / "−12 m". */
export function signedDistance(m: number): string {
  const r = Math.round(m);
  if (r === 0) return 'same distance';
  return `${r > 0 ? '+' : '−'}${Math.abs(r)} m`;
}

export function isoDate(d: { year: number; month: number; day: number }): string {
  return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
}

export function parseIsoDate(s: string): { year: number; month: number; day: number } | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return undefined;
  return { year, month, day };
}

/**
 * What the page shows, kept in the URL fragment so a link reproduces the
 * same walk: #area=helsinki&a=-166,-76&b=441,-455&d=2026-07-15&t=14:00&p=4&s=1.3
 */
import type { Point } from '../route/planner.ts';
import { parseIsoDate } from './format.ts';

export interface ViewState {
  area: string;
  a?: Point;
  b?: Point;
  date?: { year: number; month: number; day: number };
  /** Minutes after local midnight. */
  minute?: number;
  penalty?: number;
  speed?: number;
}

const num = (s: string | null): number | undefined => {
  if (s === null || s.trim() === '') return undefined;
  const v = Number(s);
  return Number.isFinite(v) ? v : undefined;
};

function point(s: string | null): Point | undefined {
  if (!s) return undefined;
  const [x, y] = s.split(',').map((v) => num(v));
  return x !== undefined && y !== undefined ? { x, y } : undefined;
}

export function parseState(hash: string, fallbackArea: string): ViewState {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const st: ViewState = { area: q.get('area') ?? fallbackArea };
  const a = point(q.get('a'));
  const b = point(q.get('b'));
  if (a) st.a = a;
  if (b) st.b = b;
  const d = parseIsoDate(q.get('d') ?? '');
  if (d) st.date = d;
  const t = /^(\d{1,2}):(\d{2})$/.exec(q.get('t') ?? '');
  if (t) {
    const m = Number(t[1]) * 60 + Number(t[2]);
    if (m >= 0 && m < 1440) st.minute = m;
  }
  const p = num(q.get('p'));
  if (p !== undefined && p >= 1 && p <= 100) st.penalty = p;
  const s = num(q.get('s'));
  if (s !== undefined && s >= 0.3 && s <= 3) st.speed = s;
  return st;
}

export function formatState(st: ViewState): string {
  const q = new URLSearchParams();
  q.set('area', st.area);
  const pt = (p: Point): string => `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`;
  if (st.a) q.set('a', pt(st.a));
  if (st.b) q.set('b', pt(st.b));
  if (st.date) {
    const { year, month, day } = st.date;
    q.set('d', `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  if (st.minute !== undefined) {
    q.set(
      't',
      `${String(Math.floor(st.minute / 60)).padStart(2, '0')}:${String(st.minute % 60).padStart(2, '0')}`,
    );
  }
  if (st.penalty !== undefined) q.set('p', String(st.penalty));
  if (st.speed !== undefined) q.set('s', String(st.speed));
  return `#${q.toString().replace(/%2C/g, ',').replace(/%3A/g, ':')}`;
}

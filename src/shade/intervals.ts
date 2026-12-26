/**
 * Sets of intervals on a line parameter, as flat sorted arrays
 * [s0, e0, s1, e1, ...] with s0 < e0 <= s1 < e1 ...
 */

export type Intervals = number[];

/** Merge possibly overlapping, unsorted [start, end] pairs into a normalised set. */
export function mergeIntervals(pairs: readonly number[], eps = 1e-12): Intervals {
  const n = pairs.length / 2;
  if (n === 0) return [];
  const idx = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => (pairs[2 * a] as number) - (pairs[2 * b] as number),
  );
  const out: number[] = [];
  for (const i of idx) {
    const s = pairs[2 * i] as number;
    const e = pairs[2 * i + 1] as number;
    if (e - s <= eps) continue;
    const last = out.length - 1;
    if (last > 0 && s <= (out[last] as number) + eps) {
      if (e > (out[last] as number)) out[last] = e;
    } else {
      out.push(s, e);
    }
  }
  return out;
}

/** Total covered length of a normalised set. */
export function intervalsLength(iv: Intervals): number {
  let s = 0;
  for (let i = 0; i < iv.length; i += 2) s += (iv[i + 1] as number) - (iv[i] as number);
  return s;
}

/** Clip a normalised set to [lo, hi]. */
export function clipIntervals(iv: Intervals, lo: number, hi: number): Intervals {
  const out: number[] = [];
  for (let i = 0; i < iv.length; i += 2) {
    const s = Math.max(lo, iv[i] as number);
    const e = Math.min(hi, iv[i + 1] as number);
    if (e > s) out.push(s, e);
  }
  return out;
}

/** Is t inside the set? */
export function intervalsContain(iv: Intervals, t: number): boolean {
  for (let i = 0; i < iv.length; i += 2) {
    if (t >= (iv[i] as number) && t <= (iv[i + 1] as number)) return true;
    if (t < (iv[i] as number)) return false;
  }
  return false;
}

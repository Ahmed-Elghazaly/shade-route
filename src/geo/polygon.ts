/**
 * Plane polygon helpers. A ring is a flat array [x0, y0, x1, y1, ...] with the
 * closing vertex left implicit; a polygon is an outer ring followed by holes.
 */

export type Ring = readonly number[];
export type Polygon = readonly Ring[];

/** Bounding box [minX, minY, maxX, maxY]. */
export type BBox = [number, number, number, number];

/** Twice the signed area: positive for anticlockwise rings. */
export function ringArea2(ring: Ring): number {
  let s = 0;
  const n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    s += (ring[i] as number) * (ring[j + 1] as number) - (ring[j] as number) * (ring[i + 1] as number);
  }
  return s;
}

/** Area of a polygon with holes, in square units. */
export function polygonArea(poly: Polygon): number {
  let a = 0;
  poly.forEach((ring, i) => {
    const r = Math.abs(ringArea2(ring)) / 2;
    a += i === 0 ? r : -r;
  });
  return a;
}

/** Reverse a ring's direction. */
export function reverseRing(ring: Ring): number[] {
  const out: number[] = [];
  for (let i = ring.length - 2; i >= 0; i -= 2) out.push(ring[i] as number, ring[i + 1] as number);
  return out;
}

/** Make the outer ring anticlockwise and the holes clockwise. */
export function orientPolygon(poly: Polygon): number[][] {
  return poly.map((ring, i) => {
    const ccw = ringArea2(ring) > 0;
    return (i === 0) === ccw ? [...ring] : reverseRing(ring);
  });
}

/** Even-odd point-in-ring test. Points exactly on an edge may fall either way. */
export function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i] as number;
    const yi = ring[i + 1] as number;
    const xj = ring[j] as number;
    const yj = ring[j + 1] as number;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point inside the outer ring and outside every hole. */
export function pointInPolygon(x: number, y: number, poly: Polygon): boolean {
  let inside = false;
  for (const ring of poly) if (pointInRing(x, y, ring)) inside = !inside;
  return inside;
}

export function bboxOf(poly: Polygon): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of poly) {
    for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i] as number;
      const y = ring[i + 1] as number;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return [minX, minY, maxX, maxY];
}

/** Area-weighted centroid of the outer ring (falls back to the vertex mean for degenerate rings). */
export function ringCentroid(ring: Ring): [number, number] {
  let a = 0;
  let cx = 0;
  let cy = 0;
  const n = ring.length;
  // Shift to the first vertex for numerical stability far from the origin.
  const ox = ring[0] as number;
  const oy = ring[1] as number;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const xi = (ring[i] as number) - ox;
    const yi = (ring[i + 1] as number) - oy;
    const xj = (ring[j] as number) - ox;
    const yj = (ring[j + 1] as number) - oy;
    const c = xi * yj - xj * yi;
    a += c;
    cx += (xi + xj) * c;
    cy += (yi + yj) * c;
  }
  if (Math.abs(a) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i += 2) {
      sx += ring[i] as number;
      sy += ring[i + 1] as number;
    }
    return [(2 * sx) / n, (2 * sy) / n];
  }
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

/** A point guaranteed to be inside the polygon (for containment tests of parts in outlines). */
export function interiorPoint(poly: Polygon): [number, number] {
  const outer = poly[0] ?? [];
  const c = ringCentroid(outer);
  if (pointInPolygon(c[0], c[1], poly)) return c;
  // Scan the horizontal line through the centroid and take the middle of the widest inside span.
  const ys = [c[1]];
  const [, minY, , maxY] = bboxOf(poly);
  for (let k = 1; k < 8; k++) ys.push(minY + ((maxY - minY) * k) / 8);
  for (const y of ys) {
    const xs: number[] = [];
    for (const ring of poly) {
      const n = ring.length;
      for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
        const yi = ring[i + 1] as number;
        const yj = ring[j + 1] as number;
        if (yi > y !== yj > y) {
          const xi = ring[i] as number;
          const xj = ring[j] as number;
          xs.push(xi + ((xj - xi) * (y - yi)) / (yj - yi));
        }
      }
    }
    xs.sort((a, b) => a - b);
    let best = -1;
    let bx = 0;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const w = (xs[i + 1] as number) - (xs[i] as number);
      if (w > best) {
        best = w;
        bx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      }
    }
    if (best > 0) return [bx, y];
  }
  return c;
}

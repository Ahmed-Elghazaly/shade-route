/**
 * Local East-North-Up coordinates on the WGS 84 ellipsoid.
 *
 * Every area is drawn and computed in metres on the plane tangent to the
 * ellipsoid at the area's origin. Over the couple of kilometres an area spans
 * the ground drops below that plane by d^2 / 2R (about 8 cm at 1 km), which is
 * far smaller than the uncertainty of any building height, so the plane is
 * treated as level ground.
 */

const A = 6_378_137; // WGS 84 semi-major axis, metres
const F = 1 / 298.257223563; // WGS 84 flattening
const E2 = F * (2 - F); // first eccentricity squared
const DEG = Math.PI / 180;

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

type Vec3 = [number, number, number];

/** Geodetic latitude, longitude (degrees) and ellipsoidal height (m) to Earth-centred coordinates. */
export function geodeticToEcef(lat: number, lon: number, h = 0): Vec3 {
  const phi = lat * DEG;
  const lam = lon * DEG;
  const sinPhi = Math.sin(phi);
  const n = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
  const cosPhi = Math.cos(phi);
  return [(n + h) * cosPhi * Math.cos(lam), (n + h) * cosPhi * Math.sin(lam), (n * (1 - E2) + h) * sinPhi];
}

/** Earth-centred coordinates back to geodetic, by Bowring's method refined to convergence. */
export function ecefToGeodetic(x: number, y: number, z: number): { lat: number; lon: number; h: number } {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let phi = Math.atan2(z, p * (1 - E2));
  let h = 0;
  for (let i = 0; i < 6; i++) {
    const sinPhi = Math.sin(phi);
    const n = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
    h = p / Math.cos(phi) - n;
    phi = Math.atan2(z, p * (1 - (E2 * n) / (n + h)));
  }
  return { lat: phi / DEG, lon: lon / DEG, h };
}

/** A tangent plane at a fixed origin, converting both ways between degrees and metres. */
export class LocalFrame {
  readonly origin: LatLon;
  private readonly o: Vec3;
  private readonly r: readonly [Vec3, Vec3, Vec3];

  constructor(origin: LatLon) {
    this.origin = origin;
    this.o = geodeticToEcef(origin.lat, origin.lon);
    const phi = origin.lat * DEG;
    const lam = origin.lon * DEG;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    const sl = Math.sin(lam);
    const cl = Math.cos(lam);
    // Rows are the unit vectors east, north and up in Earth-centred coordinates.
    this.r = [
      [-sl, cl, 0],
      [-sp * cl, -sp * sl, cp],
      [cp * cl, cp * sl, sp],
    ];
  }

  /** Metres east and north of the origin, for a point on the ellipsoid surface. */
  toLocal(lat: number, lon: number): [number, number] {
    const p = geodeticToEcef(lat, lon);
    const d: Vec3 = [p[0] - this.o[0], p[1] - this.o[1], p[2] - this.o[2]];
    const [e, n] = this.r;
    return [e[0] * d[0] + e[1] * d[1] + e[2] * d[2], n[0] * d[0] + n[1] * d[1] + n[2] * d[2]];
  }

  /** Inverse of {@link toLocal}: the surface point whose projection is (x, y). */
  toLatLon(x: number, y: number): LatLon {
    const [e, n, u] = this.r;
    // The surface point lies a little below the plane; solve for that drop.
    let up = 0;
    let result = { lat: this.origin.lat, lon: this.origin.lon, h: 0 };
    for (let i = 0; i < 4; i++) {
      const px = this.o[0] + e[0] * x + n[0] * y + u[0] * up;
      const py = this.o[1] + e[1] * x + n[1] * y + u[1] * up;
      const pz = this.o[2] + e[2] * x + n[2] * y + u[2] * up;
      result = ecefToGeodetic(px, py, pz);
      up -= result.h;
    }
    return { lat: result.lat, lon: result.lon };
  }
}

/** Great-circle-free distance on the ellipsoid surface for short spans, via the local frame. */
export function localDistance(frame: LocalFrame, a: LatLon, b: LatLon): number {
  const [ax, ay] = frame.toLocal(a.lat, a.lon);
  const [bx, by] = frame.toLocal(b.lat, b.lon);
  return Math.hypot(bx - ax, by - ay);
}

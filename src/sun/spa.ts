/**
 * NREL Solar Position Algorithm (SPA).
 *
 * A direct implementation of I. Reda and A. Andreas, "Solar Position Algorithm
 * for Solar Radiation Applications", NREL/TP-560-34302 (2003, revised January
 * 2008). The paper states an uncertainty of +/-0.0003 degrees for the years
 * -2000 to 6000. Section numbers in the comments refer to that report.
 *
 * Everything is in degrees unless a name ends in `Rad`.
 */
import {
  B0,
  B1,
  L0,
  L1,
  L2,
  L3,
  L4,
  L5,
  NUTATION_ABCD,
  NUTATION_Y,
  R0,
  R1,
  R2,
  R3,
  R4,
} from './spaTables.ts';

export interface SpaInput {
  /** Instant as milliseconds since the Unix epoch (UTC). */
  readonly timeMs: number;
  /** Observer latitude, degrees north. */
  readonly latitude: number;
  /** Observer longitude, degrees east. */
  readonly longitude: number;
  /** Observer elevation above sea level, metres. */
  readonly elevation?: number;
  /** Mean annual local pressure, millibars. */
  readonly pressure?: number;
  /** Mean annual local temperature, degrees Celsius. */
  readonly temperature?: number;
  /** Difference between Terrestrial Time and UT1, seconds. Defaults to {@link deltaT}. */
  readonly deltaT?: number;
  /** Refraction at sunrise and sunset, degrees (0.5667 in the paper). */
  readonly atmosphericRefraction?: number;
}

export interface SunPosition {
  /** Topocentric zenith angle, corrected for refraction. */
  readonly zenith: number;
  /** Topocentric elevation above the horizon, corrected for refraction. */
  readonly elevation: number;
  /** Elevation without the refraction correction. */
  readonly elevationGeometric: number;
  /** Azimuth eastward from north, 0..360. */
  readonly azimuth: number;
  /** Topocentric declination. */
  readonly declination: number;
  /** Topocentric right ascension, 0..360. */
  readonly rightAscension: number;
  /** Topocentric local hour angle, 0..360. */
  readonly hourAngle: number;
  /** Earth radius vector, astronomical units. */
  readonly radiusVector: number;
  /** Equation of time, minutes. */
  readonly equationOfTime: number;
  /** Julian Day (UT) of the input instant. */
  readonly julianDay: number;
}

const DEG = Math.PI / 180;

const sinD = (x: number): number => Math.sin(x * DEG);
const cosD = (x: number): number => Math.cos(x * DEG);
const tanD = (x: number): number => Math.tan(x * DEG);

/** Reduce an angle to 0..360 (Section 3.2.6 "limit to 0..360"). */
export function limitDegrees(x: number): number {
  const r = x % 360;
  return r < 0 ? r + 360 : r;
}

/** Reduce an angle to -180..180. */
function limitDegrees180pm(x: number): number {
  const r = limitDegrees(x);
  return r > 180 ? r - 360 : r;
}

/**
 * Julian Day from a Unix time in milliseconds.
 *
 * Equivalent to Section 3.1.1 for the Gregorian calendar, written directly from
 * the epoch (JD 2440587.5 = 1970-01-01T00:00Z) so it is exact for every
 * instant JavaScript can represent.
 */
export function julianDay(timeMs: number): number {
  return timeMs / 86_400_000 + 2_440_587.5;
}

/**
 * Julian Day from calendar fields, exactly as Section 3.1.1 (equation 4),
 * including the Julian-calendar branch before 1582-10-15. Used by tests to check
 * {@link julianDay} against the paper's own formula.
 */
export function julianDayFromCalendar(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  let y = year;
  let m = month;
  const d = day + (hour + (minute + second / 60) / 60) / 24;
  if (m < 3) {
    y -= 1;
    m += 12;
  }
  let jd = Math.trunc(365.25 * (y + 4716)) + Math.trunc(30.6001 * (m + 1)) + d - 1524.5;
  if (jd > 2_299_160) {
    const a = Math.trunc(y / 100);
    jd += 2 - a + Math.trunc(a / 4);
  }
  return jd;
}

/**
 * Delta T (TT - UT1) in seconds for a decimal year.
 *
 * Uses the polynomial expressions of Espenak and Meeus (NASA, "Five Millennium
 * Canon of Solar Eclipses", 2006) for 1900-2005, and for 2005 onward a fit to the
 * values the IERS has published since then
 * (about 69.2 s since 2023, held there for later years). An error of one second moves the sun by about
 * 0.004 degrees, far below anything that matters for a shadow.
 */
export function deltaT(decimalYear: number): number {
  const y = decimalYear;
  if (y >= 2005) {
    // IERS values: 64.69 s (2005.0), 69.36 s (2020.0), then slowly falling to
    // about 69.2 s by 2023, where it has stayed within a few tenths since.
    if (y < 2020) return 64.69 + (69.36 - 64.69) * ((y - 2005) / 15);
    return 69.36 - 0.05 * Math.min(y - 2020, 3.2);
  }
  if (y >= 1986) {
    const t = y - 2000;
    return (
      63.86 +
      0.3345 * t -
      0.060374 * t ** 2 +
      0.0017275 * t ** 3 +
      0.000651814 * t ** 4 +
      0.00002373599 * t ** 5
    );
  }
  if (y >= 1961) {
    const t = y - 1975;
    return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718;
  }
  if (y >= 1941) {
    const t = y - 1950;
    return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547;
  }
  if (y >= 1920) {
    const t = y - 1920;
    return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3;
  }
  if (y >= 1900) {
    const t = y - 1900;
    return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4;
  }
  // Long-term parabola (Morrison and Stephenson 2004), used outside the modern era.
  const u = (y - 1820) / 100;
  return -20 + 32 * u * u;
}

/** Decimal year of an instant, for {@link deltaT}. */
export function decimalYear(timeMs: number): number {
  const d = new Date(timeMs);
  const y = d.getUTCFullYear();
  const start = Date.UTC(y, 0, 1);
  const end = Date.UTC(y + 1, 0, 1);
  return y + (timeMs - start) / (end - start);
}

/** Sum of A cos(B + C x) over a table (Section 3.2.1, equation 9). */
function periodicSum(table: readonly (readonly number[])[], x: number): number {
  let s = 0;
  for (const row of table) {
    s += (row[0] as number) * Math.cos((row[1] as number) + (row[2] as number) * x);
  }
  return s;
}

/** Combine the series of one Earth quantity (equation 11). */
function earthValue(series: readonly number[], jme: number): number {
  let s = 0;
  let p = 1;
  for (const term of series) {
    s += term * p;
    p *= jme;
  }
  return s / 1e8;
}

/** Third-order polynomial a + b x + c x^2 + x^3 / d, used for the nutation arguments. */
function poly3(a: number, b: number, c: number, d: number, x: number): number {
  return a + b * x + c * x * x + (x * x * x) / d;
}

/** Everything that depends only on the instant, not on the observer. */
export interface SpaGeocentric {
  readonly jd: number;
  readonly jc: number;
  readonly jme: number;
  /** Geocentric apparent right ascension. */
  readonly alpha: number;
  /** Geocentric declination. */
  readonly delta: number;
  /** Apparent sidereal time at Greenwich. */
  readonly nu: number;
  /** Earth radius vector, AU. */
  readonly r: number;
  /** Equation of time, minutes. */
  readonly eot: number;
}

/** Sections 3.1 to 3.9, and the equation of time (Appendix A.1). */
export function spaGeocentric(timeMs: number, dT: number): SpaGeocentric {
  const jd = julianDay(timeMs);
  const jde = jd + dT / 86_400; // equation 5
  const jc = (jd - 2_451_545) / 36_525; // equation 6
  const jce = (jde - 2_451_545) / 36_525; // equation 7
  const jme = jce / 10; // equation 8

  // 3.2 Earth heliocentric longitude, latitude and radius vector.
  const lRad = earthValue(
    [L0, L1, L2, L3, L4, L5].map((t) => periodicSum(t, jme)),
    jme,
  );
  const l = limitDegrees(lRad / DEG);
  const b =
    earthValue(
      [B0, B1].map((t) => periodicSum(t, jme)),
      jme,
    ) / DEG;
  const r = earthValue(
    [R0, R1, R2, R3, R4].map((t) => periodicSum(t, jme)),
    jme,
  );

  // 3.3 Geocentric longitude and latitude.
  const theta = limitDegrees(l + 180);
  const beta = -b;

  // 3.4 Nutation in longitude and obliquity.
  const x = [
    poly3(297.85036, 445_267.11148, -0.0019142, 189_474, jce), // mean elongation of the moon
    poly3(357.52772, 35_999.05034, -0.0001603, -300_000, jce), // mean anomaly of the sun
    poly3(134.96298, 477_198.867398, 0.0086972, 56_250, jce), // mean anomaly of the moon
    poly3(93.27191, 483_202.017538, -0.0036825, 327_270, jce), // moon argument of latitude
    poly3(125.04452, -1934.136261, 0.0020708, 450_000, jce), // moon ascending node
  ] as const;
  let dPsi = 0;
  let dEps = 0;
  for (let i = 0; i < NUTATION_ABCD.length; i++) {
    const y = NUTATION_Y[i] as readonly number[];
    const c = NUTATION_ABCD[i] as readonly number[];
    let arg = 0;
    for (let j = 0; j < 5; j++) arg += (x[j] as number) * (y[j] as number);
    dPsi += ((c[0] as number) + (c[1] as number) * jce) * sinD(arg);
    dEps += ((c[2] as number) + (c[3] as number) * jce) * cosD(arg);
  }
  dPsi /= 36_000_000;
  dEps /= 36_000_000;

  // 3.5 True obliquity of the ecliptic.
  const u = jme / 10;
  const eps0 =
    84_381.448 +
    u *
      (-4680.93 +
        u *
          (-1.55 +
            u *
              (1999.25 +
                u *
                  (-51.38 +
                    u * (-249.67 + u * (-39.05 + u * (7.12 + u * (27.87 + u * (5.79 + u * 2.45)))))))));
  const eps = eps0 / 3600 + dEps;

  // 3.6 Aberration correction, 3.7 apparent sun longitude.
  const dTau = -20.4898 / (3600 * r);
  const lambda = theta + dPsi + dTau;

  // 3.8 Apparent sidereal time at Greenwich.
  const nu0 = limitDegrees(
    280.46061837 + 360.98564736629 * (jd - 2_451_545) + 0.000387933 * jc * jc - (jc * jc * jc) / 38_710_000,
  );
  const nu = nu0 + dPsi * cosD(eps);

  // 3.9 Geocentric right ascension and declination.
  const alpha = limitDegrees(
    Math.atan2(sinD(lambda) * cosD(eps) - tanD(beta) * sinD(eps), cosD(lambda)) / DEG,
  );
  const delta = Math.asin(sinD(beta) * cosD(eps) + cosD(beta) * sinD(eps) * sinD(lambda)) / DEG;

  // Appendix A.1 Equation of time.
  const m = limitDegrees(
    280.4664567 +
      jme *
        (360_007.6982779 + jme * (0.03032028 + jme * (1 / 49_931 + jme * (-1 / 15_300 - jme / 2_000_000)))),
  );
  let eot = 4 * limitDegrees180pm(m - 0.0057183 - alpha + dPsi * cosD(eps));
  if (eot > 20) eot -= 1440;
  if (eot < -20) eot += 1440;

  return { jd, jc, jme, alpha, delta, nu, r, eot };
}

/** Sections 3.10 to 3.15: the observer-dependent part. */
export function spaTopocentric(geo: SpaGeocentric, input: SpaInput): SunPosition {
  const lat = input.latitude;
  const elev = input.elevation ?? 0;
  const pressure = input.pressure ?? 1013.25;
  const temperature = input.temperature ?? 20;
  const atmosRefract = input.atmosphericRefraction ?? 0.5667;

  // 3.10 Observer local hour angle.
  const h = limitDegrees(geo.nu + input.longitude - geo.alpha);

  // 3.11 Topocentric right ascension and declination (parallax).
  const xi = 8.794 / (3600 * geo.r);
  const uTerm = Math.atan(0.99664719 * tanD(lat));
  const xTerm = Math.cos(uTerm) + (elev / 6_378_140) * cosD(lat);
  const yTerm = 0.99664719 * Math.sin(uTerm) + (elev / 6_378_140) * sinD(lat);
  const dAlpha = Math.atan2(-xTerm * sinD(xi) * sinD(h), cosD(geo.delta) - xTerm * sinD(xi) * cosD(h)) / DEG;
  const alphaPrime = geo.alpha + dAlpha;
  const deltaPrime =
    Math.atan2(
      (sinD(geo.delta) - yTerm * sinD(xi)) * cosD(dAlpha),
      cosD(geo.delta) - xTerm * sinD(xi) * cosD(h),
    ) / DEG;

  // 3.12 Topocentric local hour angle.
  const hPrime = h - dAlpha;

  // 3.13 Topocentric zenith angle, with refraction.
  const e0 = Math.asin(sinD(lat) * sinD(deltaPrime) + cosD(lat) * cosD(deltaPrime) * cosD(hPrime)) / DEG;
  let dE = 0;
  if (e0 >= -1 * (0.26667 + atmosRefract)) {
    dE = (pressure / 1010) * (283 / (273 + temperature)) * (1.02 / (60 * tanD(e0 + 10.3 / (e0 + 5.11))));
  }
  const e = e0 + dE;
  const zenith = 90 - e;

  // 3.14 / 3.15 Topocentric azimuth, measured eastward from north.
  const gamma = limitDegrees(
    Math.atan2(sinD(hPrime), cosD(hPrime) * sinD(lat) - tanD(deltaPrime) * cosD(lat)) / DEG,
  );
  const azimuth = limitDegrees(gamma + 180);

  return {
    zenith,
    elevation: e,
    elevationGeometric: e0,
    azimuth,
    declination: deltaPrime,
    rightAscension: limitDegrees(alphaPrime),
    hourAngle: limitDegrees(hPrime),
    radiusVector: geo.r,
    equationOfTime: geo.eot,
    julianDay: geo.jd,
  };
}

/** Full solar position for one instant and place. */
export function sunPosition(input: SpaInput): SunPosition {
  const dT = input.deltaT ?? deltaT(decimalYear(input.timeMs));
  return spaTopocentric(spaGeocentric(input.timeMs, dT), input);
}

/**
 * Unit vector pointing from the observer toward the sun in a local East-North-Up
 * frame, using the refracted (apparent) elevation, which is what casts shadows.
 */
export function sunDirection(pos: Pick<SunPosition, 'azimuth' | 'elevation'>): [number, number, number] {
  const ce = cosD(pos.elevation);
  return [ce * sinD(pos.azimuth), ce * cosD(pos.azimuth), sinD(pos.elevation)];
}

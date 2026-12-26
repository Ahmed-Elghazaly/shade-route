# The sun's position

Shadeway uses the **NREL Solar Position Algorithm (SPA)**: I. Reda and A. Andreas, _Solar Position Algorithm for
Solar Radiation Applications_, NREL/TP-560-34302, National Renewable Energy Laboratory (2003, revised January
2008). The report gives an uncertainty of **±0.0003°** in zenith and azimuth for the years −2000 to 6000.
It is the algorithm behind NREL's own online calculator and pvlib's reference solar position.

`src/sun/spa.ts` follows the report section by section:

| Step                                                | Section   | What it does                                            |
| --------------------------------------------------- | --------- | ------------------------------------------------------- |
| Julian Day, ephemeris day, century, millennium      | 3.1       | Time scales, with ΔT = TT − UT1                         |
| Earth heliocentric longitude, latitude, radius      | 3.2       | VSOP87 periodic terms (Meeus' abridgement, Table A4.2)  |
| Geocentric longitude and latitude                   | 3.3       |                                                         |
| Nutation in longitude and obliquity                 | 3.4       | 63-term series (Table A4.3)                             |
| True obliquity of the ecliptic                      | 3.5       | Laskar's 10th-order polynomial                          |
| Aberration, apparent longitude                      | 3.6–3.7   |                                                         |
| Apparent sidereal time at Greenwich                 | 3.8       |                                                         |
| Geocentric right ascension and declination          | 3.9       |                                                         |
| Local hour angle, parallax, topocentric coordinates | 3.10–3.12 | Observer's latitude, longitude and elevation            |
| Elevation with atmospheric refraction               | 3.13      | Pressure and temperature (defaults 1013.25 mbar, 20 °C) |
| Azimuth                                             | 3.14–3.15 | Eastward from north                                     |
| Equation of time                                    | A.1       |                                                         |

The periodic-term tables in `src/sun/spaTables.ts` are the report's, transcribed and checked against the copy in
pvlib-python.

## ΔT

ΔT (the difference between atomic time and the Earth's rotation) comes from the Espenak and Meeus polynomials
(NASA, _Five Millennium Canon of Solar Eclipses_, 2006) up to 2005, then from IERS values: 64.69 s in 2005,
69.36 s in 2020, and about 69.2 s since 2023, held there for later years. An error of one second in ΔT moves the
sun by about 0.004°; the test suite checks that bound.

## Which elevation casts shadows

Shadows use the **apparent** (refracted) elevation: light follows the bent path, so the shadow does too. The
difference matters at low sun: at 5° the refraction correction is about 0.16°, which lengthens the shadow of a 20 m
building at head height by about 6 m.

## Sunrise and sunset

`src/sun/day.ts` finds them by bisection on the full SPA: the instants the sun's centre is 0.8333° below the
geometric horizon (34′ of refraction plus 16′ of the sun's semi-diameter), the standard definition. A sunset just
after midnight (high latitudes in summer) belongs to the day it ends. "Highest at" is the moment of maximum
elevation, found by golden-section search; it differs by seconds from the transit (zero hour angle), because the
declination drifts during the day.

## How it is checked

`tests/spa.test.ts` and `tests/day.test.ts`:

- **The report's worked example** (Table A5.1: 17 October 2003, 12:30:30 MST, Golden, Colorado): zenith
  50.11162°, azimuth 194.34024°, declination −9.316179°, Julian Day 2452930.312847, radius vector 0.9965422974 AU,
  equation of time 14.641503 min. All match to the digits printed.
- **400 random cases against pvlib** (0.16.2, `pvlib.spa.solar_position_numpy`, an independent NumPy port of the
  same algorithm): random instants from 1950 to 2050, latitudes ±89°, elevations 0 to 3,000 m, pressures 700 to
  1,050 mbar, temperatures −20 to 45 °C and ΔT from 30 to 75 s. Worst disagreement: under **10⁻⁶ degrees** in
  zenith, elevation and azimuth. `scripts/make-spa-fixtures.py` regenerates the cases.
- **The Julian Day** formula against Table A4.1's examples, including the Julian calendar before 1582.
- **Sunrise and sunset** for Cairo, Helsinki, Sydney, Quito and Reykjavik on five dates each, within 2 s of a
  bisection on pvlib's SPA (`scripts/make-sunrise-fixtures.py`), and within 10 s of SPA's own interpolated
  method (Appendix A.2) where that method is at its best. Polar day and polar night are recognised.

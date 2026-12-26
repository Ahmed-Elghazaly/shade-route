# Third-party notices

The code in this repository is MIT-licensed (see [LICENSE](LICENSE)). The app has **no runtime dependencies**: the
sun, shadow, routing and PBF code is all in `src/`. It bundles or uses the following.

## Data

### OpenStreetMap (`data/source/helsinki/`, `src/data/helsinki.json`, `e2e/fixtures/mini-overpass.json`)

Map data © **OpenStreetMap contributors** (https://www.openstreetmap.org/copyright), available under the
**Open Database Licence (ODbL) 1.0** (https://opendatacommons.org/licenses/odbl/1-0/). The app shows this
attribution on the page and in its "How it works" panel.

`src/data/helsinki.json` and `e2e/fixtures/mini-overpass.json` are derived databases made from the extract in
`data/source/helsinki/` by `scripts/build-area.ts` and `scripts/make-e2e-fixture.ts`. Under the ODbL they are
offered under the ODbL as well, and anyone can rebuild them from the source extract with `npm run data:build`.

The extract itself was obtained from the test data shipped in **pyrosm** 0.29.1 (https://github.com/pyrosm/pyrosm,
MIT licence for the code). See `data/source/SOURCES.md`.

Areas that people load or download themselves in the app are OpenStreetMap data under the same licence; the app
keeps them in the browser only.

## Algorithms and reference values

- **NREL Solar Position Algorithm**: I. Reda and A. Andreas, _Solar Position Algorithm for Solar Radiation
  Applications_, NREL/TP-560-34302 (2003, revised 2008). The periodic-term tables in `src/sun/spaTables.ts` are
  the report's (Tables A4.2 and A4.3), which in turn come from VSOP87 as abridged by J. Meeus, _Astronomical
  Algorithms_. The implementation in `src/sun/spa.ts` is this project's own.
- **ΔT**: F. Espenak and J. Meeus, _Five Millennium Canon of Solar Eclipses: −1999 to +3000_, NASA/TP-2006-214141;
  recent values from IERS bulletins.
- **pvlib-python** 0.16.2 (https://github.com/pvlib/pvlib-python, BSD 3-Clause, © pvlib python Developers):
  used only to generate the reference numbers in `tests/fixtures/` (`scripts/make-spa-fixtures.py`,
  `scripts/make-sunrise-fixtures.py`) and to cross-check the transcription of the SPA tables. No pvlib code is
  included in the app.
- **pyosmium** (BSD 2-Clause) was used once to count the objects in the Helsinki extract, the counts the PBF
  reader test checks against.

## Development tools (not shipped)

TypeScript, Vite, Vitest, Playwright, ESLint, typescript-eslint and Prettier, each under its own licence (MIT or
Apache-2.0), installed from npm as dev dependencies.

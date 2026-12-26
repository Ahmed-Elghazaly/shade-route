# Shadeway

**[Open the live site](https://ahmed-elghazaly.github.io/shade-route/)**

**Plan a walk that stays in the shade.** Pick two points and a time. Shadeway works out exactly where every
building's shadow falls, from real building footprints and heights and the precise position of the sun, and finds
the route that trades a little distance for a lot of shade. Then it shows how that changes through the day.

It runs entirely in the browser: no server, no API keys, no tracking. Central Helsinki ships with the app, and you
can load any neighbourhood on Earth from OpenStreetMap.

| A July afternoon: 81% shade instead of 51%, for 11 m more walking | The same walk at 19:30, with long evening shadows |
| ----------------------------------------------------------------- | ------------------------------------------------- |
| ![The planner and map at 14:00](docs/images/hero.jpg)             | ![The map at 19:30](docs/images/evening.jpg)      |

| The two routes compared, and the whole day                | How it works, with this area's height sources    | On a phone                             |
| --------------------------------------------------------- | ------------------------------------------------ | -------------------------------------- |
| ![Route cards and the day chart](docs/images/results.jpg) | ![The How it works panel](docs/images/about.jpg) | ![Phone layout](docs/images/phone.jpg) |

_Screenshots are real renders of the production build in headless Chromium (`scripts/screenshots.ts`)._

---

## Contents

- [What it does](#what-it-does)
- [How it works, in one minute](#how-it-works-in-one-minute)
- [How accurate is it?](#how-accurate-is-it)
- [Quick start](#quick-start)
- [Your own area](#your-own-area)
- [Project scripts](#project-scripts)
- [Project layout](#project-layout)
- [Tech stack and why](#tech-stack-and-why)
- [Testing](#testing)
- [Data sources and licences](#data-sources-and-licences)
- [Known limits](#known-limits)
- [Deploying](#deploying)
- [Licence](#licence)

---

## What it does

- **Shadows you can trust.** Every building's shadow is drawn as the exact polygon the router uses, updated for the
  date and minute you choose. Press play to watch them sweep across the city from sunrise to sunset.
- **A shade route and the shortest route, side by side**: distance, walking time, share of the walk in shade,
  minutes in the sun, and a strip showing exactly which stretches are sunny. On the map the shade route is blue
  where it's shaded and orange where it isn't.
- **One slider for the trade-off.** "How much do you mind the sun?" runs from _shortest_ through "a sunny metre
  counts as four shaded ones" to _shade at any cost_.
- **The sun moves while you walk.** Each street is judged with the sun as it will be when you get there, at your
  walking pace.
- **The whole day at a glance**: how shady this route, the shortest route, and the best route for each departure
  time would be if you left at any other time. Tap the chart to leave then.
- **Honest about its data.** Buildings whose heights are estimated are hatched on the map. Every result says how
  much of its shade comes from buildings with tagged heights alone. Hover any building to see its height and where
  that height came from, or any spot to see what is blocking the sun.
- **Any date**: today, the solstices and equinox are one tap away. A sun dial shows the sun's path and where it
  is now, with sunrise, sunset and its highest point.
- **Your own area**: open an OpenStreetMap extract or Overpass export, or download a neighbourhood directly.
- **Links that reproduce a walk**: the start, end, date, time and setting live in the page address.
- **Works on a phone** (map above, planner below, pinch to zoom, drag the pins) and with a keyboard (arrow keys
  pan, + and − zoom, the chart takes arrow keys).

## How it works, in one minute

1. **The sun** comes from NREL's **Solar Position Algorithm** (Reda and Andreas), accurate to 0.0003°, with
   atmospheric refraction. → [docs/SUN.md](docs/SUN.md)
2. **Buildings** are prisms: OpenStreetMap footprints, from their underside to their roof, with heights from
   `height` tags, storeys × 3 m, or a documented estimate. → [docs/HEIGHTS.md](docs/HEIGHTS.md)
3. **Shadows** are computed where they matter, on a level plane at head height (1.5 m). A building's shadow there
   is its footprint swept away from the sun, a Minkowski sum that is computed exactly as one polygon plus one
   parallelogram per sun-facing wall. Every street is cut into exact shaded and sunny stretches.
   → [docs/SHADOWS.md](docs/SHADOWS.md)
4. **The route** is a time-dependent A\* over the real walking network, where a sunny metre costs λ shaded metres.
   The chosen route is then re-measured exactly, 15 m at a time, each stretch with the sun at the instant you walk
   it. → [docs/ROUTING.md](docs/ROUTING.md)

The design of the code is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How accurate is it?

What is checked, and against what:

| Part               | Check                                                                                                  | Result                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Sun position       | NREL report's worked example (Golden, 17 Oct 2003)                                                     | zenith 50.11162°, azimuth 194.34024°, all digits match |
| Sun position       | 400 random cases against pvlib's independent SPA port (1950 to 2050, all latitudes)                    | worst difference under 0.000001°                       |
| Sunrise and sunset | 25 place-dates (Cairo, Helsinki, Sydney, Quito, Reykjavik) against a bisection on pvlib                | within 2 s                                             |
| Shadows            | Swept-shadow intervals against independent ray casting at 8,000 random points on real paths, four suns | 8,000 of 8,000 agree                                   |
| Shadows            | Hand-calculated towers, canopies, low walls, night                                                     | exact (to the 1 cm wall nudge)                         |
| Routing            | Shortest route against Dijkstra, 40 random pairs                                                       | equal                                                  |
| Routing            | Shade-weighted route with a still sun against Dijkstra, 36 pairs at λ = 2, 4, 10                       | equal                                                  |
| PBF reader         | Object counts and values against pyosmium on the bundled extract                                       | equal                                                  |

What the accuracy really depends on is the **input data**, and the app says so: in the Helsinki extract half of
the building footprint has heights from its own tags, and the rest is estimated from tagged neighbours (41%) or a
default for the kind of building (9%). Trees, awnings and terrain are not modelled. See
[Known limits](#known-limits).

## Quick start

Needs Node.js 20.19 or newer (22 recommended, see `.nvmrc`).

```sh
npm install
npm run dev        # http://localhost:5173
```

The bundled area is already built. To rebuild it from the source extract:

```sh
npm run data:build
```

## Your own area

Choose **Use your own area** under the planner.

- **Download** (in the deployed app): enter a latitude, longitude and radius up to 1.2 km. The page asks the public
  Overpass API for that box, builds the area in your browser and opens it. The Content Security Policy allows that
  one host and nothing else.
- **Open a file**: an `.osm.pbf` extract (for example from Geofabrik or BBBike, cut to a neighbourhood), or Overpass
  JSON. The dialog shows the exact Overpass query to paste into overpass-turbo.eu.

Give the area's time zone (for example `Africa/Cairo`) so the clock times are right. Nothing is uploaded anywhere.

To bundle an area with the app, add its extract to `data/source/`, an entry to `scripts/areas.ts`, and an entry to
`src/data/areas.ts`, then run `npm run data:build`.

## Project scripts

| Script                          | What it does                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| `npm run dev`                   | Development server                                                                           |
| `npm run build`                 | Type-check and production build into `dist/` (with a strict Content Security Policy)         |
| `npm run build:demo`            | Build for sandboxed preview frames into `dist-demo/` (no CSP of its own, no download option) |
| `npm run check`                 | Type-check, lint, formatting and unit tests: what CI runs                                    |
| `npm test` / `npm run coverage` | Unit tests (Vitest) / with coverage                                                          |
| `npm run test:e2e`              | Browser tests (Playwright, desktop and phone) against the production build                   |
| `npm run data:build`            | Rebuild `src/data/*.json` from `data/source/`                                                |
| `npm run data:check`            | Rebuild and fail if anything changed (CI)                                                    |
| `npm run screenshots`           | Render the README screenshots (needs `vite preview` running)                                 |

## Project layout

```
src/sun/       NREL SPA, time zones, sunrise and sunset
src/geo/       WGS 84 tangent plane, polygons
src/osm/       PBF and Overpass readers, multipolygons, heights, area builder
src/shade/     exact shadows and shade along streets
src/route/     walking graph, A*, route measurement
src/engine/    one area's session, shared by worker and page
src/app/       the page, the worker client, links, your own area
src/render/    map, day chart, sun dial
src/data/      bundled area
scripts/       data build, reference-data generators, screenshots
tests/         unit tests, with pvlib reference fixtures
e2e/           browser tests
docs/          the maths and the data, in detail
```

## Tech stack and why

- **TypeScript (strict, with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`) and Vite.** No
  framework: the page is a handful of controls around a canvas.
- **No runtime dependencies.** The sun, the geometry, the router and the OSM PBF reader are this project's own,
  each tested directly. That keeps the bundle small (about 33 kB of gzipped code plus the area data) and makes
  every number traceable to a line of code.
- **Canvas 2D** for the map, in local metres. Shadows are drawn as the router's own polygons, unioned with a
  non-zero fill so overlaps don't darken.
- **A Web Worker** plans routes and streams the day profile, with an automatic fallback to the page where workers
  are refused.
- **SVG** for the day chart, with a crosshair readout, a legend and a table view, so no value depends on hover or
  colour alone.

## Testing

```sh
npm run check      # 79 unit tests, about 1 s
npm run test:e2e   # 14 browser tests on desktop and phone sizes (2 skipped by design: hover on phone, phone layout on desktop)
```

Unit tests cover everything outside the DOM, at about 94% of lines. The reference data for the sun comes from
pvlib (`scripts/make-spa-fixtures.py`, `scripts/make-sunrise-fixtures.py`). The browser tests plan routes, check
that no request leaves the page, move pins, read the hover readout, load an area from a file, run without Web
Workers, and check the phone layout. To use an installed Chromium instead of Playwright's own download, set
`CHROMIUM_PATH`.

## Data sources and licences

- **Map data** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the
  [Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/). The bundled Helsinki extract (data as
  of 21 April 2019) comes from the test data shipped with pyrosm 0.29.1. The built area files are derived databases
  under the ODbL too. See [data/source/SOURCES.md](data/source/SOURCES.md).
- **Solar Position Algorithm**: Reda and Andreas, NREL/TP-560-34302. **ΔT**: Espenak and Meeus, NASA, and IERS.
- **pvlib-python** (BSD-3) generated the test reference values only.

Full details in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Known limits

- **Trees, awnings and parasols are not modelled.** In many cities trees are the biggest source of shade, but
  their crowns are rarely mapped.
- **Heights are only as good as the map.** Untagged buildings are estimated; the app hatches them and reports the
  shade that does not depend on them.
- **Level ground.** Hills are not modelled.
- **Flat roofs.** Pitched roofs are modelled at ridge height, which makes their shadows slightly too long.
- **Shade means the sun's disc is hidden.** It is not a temperature model.
- **The bundled extract is from 2019.** Buildings built or mapped since are missing; downloading an area gets
  today's data.
- **Areas larger than a couple of kilometres across** get slow to plan in a browser; the download is capped at a
  1.2 km radius.

## Deploying

`.github/workflows/pages.yml` builds and publishes `dist/` to GitHub Pages on every push to `main`
(`base: './'` makes it work under a sub-path). `.github/workflows/ci.yml` runs the checks, the data check, the build
and the browser tests.

## Licence

Code: MIT, see [LICENSE](LICENSE). Map data: ODbL, see above.

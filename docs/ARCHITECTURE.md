# Architecture

```
src/
  sun/        spa.ts (NREL SPA), spaTables.ts, day.ts (time zones, sunrise, sunset)
  geo/        enu.ts (WGS 84 local tangent plane), polygon.ts
  osm/        protobuf.ts + pbf.ts (OSM PBF reader), overpass.ts, rings.ts (multipolygons),
              heights.ts (Simple 3D Buildings), buildArea.ts (OSM -> AreaData)
  area/       types.ts: the compact area format the app runs on
  shade/      shadows.ts (exact swept shadows, ray casting), engine.ts (shade along a line at an instant),
              intervals.ts
  route/      graph.ts (walking graph, snapping), heap.ts, planner.ts (time-dependent A*, exact measurement)
  engine/     session.ts: everything for one area, shared by the worker and the page
  worker.ts   the route worker
  app/        App.ts (the page), client.ts (worker or in-page fallback), state.ts (the link), format.ts,
              importArea.ts (your own area)
  render/     MapView.ts (canvas map), DayChart.ts (SVG chart), SunDial.ts, palette.ts
  data/       helsinki.json (built), areas.ts
scripts/      build-area.ts, areas.ts, screenshots.ts, make-*-fixtures (pvlib reference data), make-e2e-fixture.ts
```

## Data flow

1. **Build time.** `npm run data:build` reads each extract in `data/source/` (checking its SHA-256), decodes it with
   the project's own PBF reader, and `buildArea` turns it into an `AreaData`: coordinates in metres on the WGS 84
   tangent plane at the area's centre, buildings with heights and their sources, the walking graph, parks and
   water. The same code runs in the browser for areas people load themselves.
2. **Page load.** The page loads the area JSON (lazily, as its own chunk), draws it, and sends it to a Web
   Worker. If workers are refused, the same `Session` runs on the page.
3. **Each change.** The page computes the sun with SPA and the whole-area `ShadowSet` for the map, then asks the
   worker for a route pair (shade route and shortest route). Answers that arrive after a newer request are
   dropped.
4. **The day.** The worker streams the day profile one departure at a time, yielding between points, so a new
   plan request never waits for the whole day.

## No network

The production build sets a Content Security Policy that allows only the page's own files, plus
`https://overpass-api.de` for people who choose to download their own area. The bundled demo makes no outside
requests at all; the browser tests assert that.

## Decisions

- **No map library.** The map is a canvas in local metres. A tile basemap would need network access and add
  little: the buildings and streets are the map.
- **No geometry library.** Polygon sweeps, clipping and point tests are a few hundred lines that are tested
  directly, and they let shade be exact intervals rather than a raster.
- **Own PBF reader.** About 300 lines with no dependencies, and verified against pyosmium on the bundled file, so
  the same decoder runs at build time and in the browser.
- **Rounded to the minute only where it is safe.** The search caches street costs per minute; the figures shown
  come from the exact measurement.

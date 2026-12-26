# Routing

## The walking network

`src/osm/buildArea.ts` takes every OpenStreetMap way a pedestrian may use: footways, pedestrian streets,
steps, paths, residential and service streets, and main roads (assumed to have pavements). It leaves out
motorways, trunk roads without a mapped sidewalk, `foot=no`, and private access unless foot access is granted.
Ways are split wherever they share a node with another walkable way; closed loops get a second split so they
become two edges. Only the largest connected piece is kept, since fragments cut off at the edge of the extract
can't be reached anyway (25 small fragments in the Helsinki extract).

Ways tagged `covered=yes`, `covered=arcade`, `covered=colonnade`, `tunnel=yes`, `tunnel=building_passage`,
`indoor=yes` or `highway=corridor` are **covered**: shaded at any hour.

Start and end points snap to the nearest point on the network (`WalkGraph.snap`), which can be partway along a
street.

## The cost

For a stretch of length L of which S metres are shaded:

cost = S + λ · (L − S)

λ is the slider ("How much do you mind the sun?"): 1 is the shortest route, 4 means a metre in the sun counts as
much as four in the shade, so a detour of up to three shaded metres is worth it to avoid one sunny metre. Because
every metre costs at least 1, straight-line distance is an admissible A* heuristic, and the search stays fast.

## The sun moves while you walk

A 15-minute walk lasts long enough for the sun to move by about 4°, and shadows move with it. So costs are
**time-dependent**: when the search reaches a street, it knows the walking distance so far, and so the time the
walker will be in the middle of that street (at the chosen pace: 1.0, 1.3 or 1.6 m/s). It costs that street with
the sun as it will be then, rounded to the minute and cached per street and minute.

That makes the search a time-dependent A*. It is exact when the sun stands still (the tests check this against
textbook Dijkstra), and a very good heuristic when it moves: each street is costed at the arrival time along the
best path found to it.

## Measuring the chosen route

The route the search returns is then **re-measured exactly**: every stretch of at most 15 m is measured with the
sun where it is at the instant the walker is in the middle of that stretch, to the millisecond. These are the
figures the page shows. The distance, time, shaded share, minutes in the sun, the shade from tagged buildings, and
the coloured stretches on the map all come from this measurement.

## A day of departures

The chart "If you left at another time" takes up to 40 departure times between sunrise and sunset and shows:

- **this shade route** (the same streets) re-measured for each departure,
- **the shortest route** re-measured for each departure,
- **the best route for that time**, planned afresh with the same λ.

All three are exact measurements, as above. Points arrive one by one from the worker while the page stays
responsive; the whole day takes about a second for the Helsinki demo walk.

## How it is checked

`tests/route.test.ts`:

- With λ = 1, the route length equals Dijkstra's shortest path on 40 random node pairs.
- With the sun held still, the route's cost equals the Dijkstra optimum of the shade-weighted cost, for λ = 2,
  4 and 10 on 36 random pairs.
- As λ grows from 1 to 25, the route never gets shorter and its sunny metres never grow (the trade-off is
  monotonic, as it must be).
- The measured stretches add up to the shaded length, tagged shade never exceeds all shade, and the drawn line is
  as long as the measured length.
- At night the whole walk is shaded; covered passages are shaded at noon; both ends on one street works.

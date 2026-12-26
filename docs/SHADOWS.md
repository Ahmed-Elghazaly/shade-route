# Shadows

## The model

Each building is a **prism**: its footprint polygon P (with any courtyards as holes), from its underside
`minHeight` (0 for an ordinary building, higher for an overhang, a canopy or an upper building part) to its top
`height`. The ground is taken as level.

What matters to a walker is whether the sun reaches **their head and shoulders**, so shade is judged on the
horizontal plane **1.5 m** above the path (`SHADE_HEIGHT` in `src/shade/shadows.ts`). A wall lower than that
casts no shade on a walker's face, and an awning-like canopy lets low sun in underneath.

## A building's shadow, exactly

Let the sun have azimuth A and apparent elevation e, and let **u** = (sin A, cos A) point toward it on the
ground. A solid point at height z shades the point on the head plane that lies

k(z) = (z − 1.5) / tan e

metres from it, directly away from the sun. So the shadow of the slab between heights z₁ = max(minHeight, 1.5)
and z₂ = height is the union of copies of P moved by every offset between −k(z₁)**u** and −k(z₂)**u**: the
**Minkowski sum** of P with a segment **s** = [a, b].

For a polygon swept along a segment, that union is exactly

(P + a) ∪ ⋃ { parallelogram swept by edge _e_ : _e_ faces the direction of the sweep }.

Why: a point covered by the sweep but not by P + a must have been entered by the moving boundary, and only an edge
whose outward normal points along the sweep can enter new ground. Back-facing edges only uncover ground that was
already covered. Holes work the same way because their edges are stored with the solid on the left.

This is computed in `buildingShadowPieces`: one translated footprint and one quad per front-facing edge. No
raster, no sampling.

## Shade along a street, exactly

For a straight piece of path from A to B, `ShadowSet.segmentShade` and `ShadeEngine.lineShade` intersect it with
every nearby piece:

- **quads** (convex) by Cyrus–Beck clipping, giving at most one parameter interval;
- **translated footprints** (any shape, with holes) by cutting the segment at every edge crossing and testing the
  middle of each piece (even-odd rule).

The intervals are merged, so overlapping shadows are counted once. The result is a list of exact shaded
stretches, in metres, along every street. The same calculation is repeated with only the buildings whose height
comes from their own tags, so every result can say how much of its shade does not depend on estimates.

### The wall nudge

Footpaths are often mapped exactly along a wall. On the sunny face of a wall the walker would sit exactly on the
edge of the building's own footprint, and rounding would decide. Every shadow is therefore moved **1 cm** away
from the sun (`WALL_NUDGE`): the sunny face of a wall is sunny and the shady face is shady, at the cost of one
centimetre.

### Finding the buildings that matter

The longest shadow any building in the area can cast is (tallest − 1.5 m) / tan e. `ShadeEngine.casters` takes a
street's bounding box, sweeps it **toward** the sun by that reach, and keeps only buildings in that strip, using a
32 m grid. At midday in Helsinki in July that is a few dozen buildings per street, so measuring a street takes
microseconds.

## Two independent methods, compared

`ShadowSet.rayBlocker(x, y)` answers the same question a different way: it casts the ray from the walker's head
toward the sun and asks whether it passes through any prism between its underside and top. It shares no geometry
with the swept-shadow method. The tests compare them at **8,000 random points on real Helsinki paths** under four
suns (from 6° to 52° high, from four directions): they agree on all of them. The whole-area shadow set and the
per-street casters are compared on 500 streets as well, and agree to the micrometre.

Simple cases are checked against hand calculations: a 21.5 m tower's shadow at 45° reaches exactly 20 m (plus the
1 cm nudge); a 3 to 4 m canopy's shadow starts 1.5 m beyond it; walls lower than 1.5 m cast nothing; at night
everything is shade.

## What is not modelled

- **Trees, awnings, arcades not tagged as covered, and parasols.** Trees in particular give a lot of shade in
  many cities, but OpenStreetMap rarely records their crowns.
- **Terrain.** The area is treated as level. Hills both cast shade and tilt shadows.
- **Roof shapes.** A pitched roof is modelled as a flat roof at the ridge height, so near a gabled building the
  shadow is slightly too long (by up to the roof's height divided by tan e).
- **The soft edge of a shadow.** The sun is a disc 0.53° across, so the edge of a shadow blurs over about 0.9 cm
  per metre between the wall and the shadow's edge. Shadows here are those of the sun's centre, which runs down
  the middle of that blur.
- **Reflected light and sky brightness.** Shade here means the sun's disc is hidden, not that it is cool.

Shadows longer than 3 km (sun below about 0.3° for a 15 m building) are capped; at that point the whole area is in
shade anyway.

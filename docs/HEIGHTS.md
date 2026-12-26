# Building heights

Footprints and heights come from OpenStreetMap, read following the
[Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings) scheme (`src/osm/heights.ts`).

## In order of preference

1. **`height`** (total height including the roof, in metres, or with units: `12 m`, `40 ft`, `12'6"`). Source
   shown as _measured height tag_.
2. **`building:levels`** × 3 m, plus `roof:height` or `roof:levels` × 3 m. Three metres a storey is what the main
   OpenStreetMap 3D renderers use. Source shown as _storeys × 3 m_.
3. **Estimated from tagged neighbours**: the median height of ordinary buildings (not sheds, houses or halls) with
   tagged heights within 150 m, if there are at least four, rounded to half a metre. Streets tend to be built to
   a similar height, so this is usually much closer than a fixed default.
4. **A default for the kind of building**: 3 m for garages, sheds and kiosks, 6 m for houses, 15 m for churches,
   mosques and halls, 9 m (three storeys) for anything else.

The underside comes from `min_height` or `building:min_level` × 3 m. Canopies (`building=roof`, carports,
shelters) without an underside are a 1 m slab at their top, or 3 to 4 m when nothing is tagged.

Sources 1 and 2 count as **tagged**; 3 and 4 as **estimated**. Estimated buildings are hatched on the map, the
hover readout says which source each building's height came from, and every route says how much of its shade
comes from tagged buildings alone (a lower bound that relies on no estimate).

## Building parts

When an outline has `building:part` areas inside it, the parts replace the outline, as Simple 3D Buildings says.
That keeps a low podium with a tall tower from being modelled as one tall block.

## What is skipped

`building=no`, anything with `location=underground` or a negative `layer`, slivers under 2 m², and buildings
whose centre falls outside the area.

## The bundled area

For central Helsinki (OpenStreetMap data of 21 April 2019) the build report (`data/build-report.json`) gives:

| Source                           | Buildings | Share of footprint |
| -------------------------------- | --------: | -----------------: |
| Measured height tag              |        29 |                 4% |
| Storeys × 3 m                    |       202 |                46% |
| Estimated from tagged neighbours |       228 |                41% |
| Default for the kind of building |        61 |                 9% |

So half of the footprint has heights from its own tags. On the Central Station to Market Square walk at 14:00 on
15 July, the shade route is 81% in shade, of which 51 percentage points come from tagged buildings alone.

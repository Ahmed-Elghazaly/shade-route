# Changelog

## 1.0.0 (20 December 2026)

First release.

- Sun position from the full NREL Solar Position Algorithm, with refraction, checked against the NREL report's
  worked example and 400 cases from pvlib.
- Exact building shadows at head height, from OpenStreetMap footprints and heights (Simple 3D Buildings), with
  estimated heights marked and tracked separately.
- Time-aware shade routing over the real walking network, with a shade-versus-distance slider, a comparison with
  the shortest route and a day profile.
- Bundled central Helsinki; any area can be loaded from an OSM PBF extract or Overpass JSON, or downloaded from the
  Overpass API.

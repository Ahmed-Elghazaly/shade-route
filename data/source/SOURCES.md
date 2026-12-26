# Source data

## helsinki/Helsinki.osm.pbf

- What: an OpenStreetMap extract of central Helsinki (bounding box 24.9351763 E to 24.9534146 E, 60.164155 N to
  60.179113 N), 24,260 nodes, 5,130 ways and 620 relations. The newest object is from 21 April 2019.
- Where from: shipped as test data inside the pyrosm 0.29.1 wheel on PyPI (`pyrosm/data/Helsinki.osm.pbf`,
  https://pypi.org/project/pyrosm/0.29.1/). pyrosm itself is MIT-licensed; the data is OpenStreetMap's.
- SHA-256: `b73e9c2c82054d654209b0127f1c3287d5900d6780a6083bf3a45ead8ba3e5ee` (checked by
  `npm run data:build`).
- Licence: © OpenStreetMap contributors, Open Database Licence 1.0 (https://opendatacommons.org/licenses/odbl/1-0/,
  https://www.openstreetmap.org/copyright).

To add an area, put an `.osm.pbf` extract or an Overpass JSON export here, add an entry to `scripts/areas.ts`
(with the file's SHA-256), and run `npm run data:build`.

/**
 * The bundled areas and where their data comes from. `npm run data:build`
 * turns each source file into src/data/<id>.json.
 */
import type { AreaConfig } from '../src/osm/buildArea.ts';

export interface AreaSource extends AreaConfig {
  /** Path of the OSM extract, relative to the repository root (.osm.pbf or Overpass JSON). */
  readonly file: string;
  /** SHA-256 of that file, so a changed download is noticed. */
  readonly sha256: string;
}

export const AREAS: readonly AreaSource[] = [
  {
    id: 'helsinki',
    name: 'Central Helsinki',
    file: 'data/source/helsinki/Helsinki.osm.pbf',
    sha256: 'b73e9c2c82054d654209b0127f1c3287d5900d6780a6083bf3a45ead8ba3e5ee',
    timeZone: 'Europe/Helsinki',
    elevation: 10,
    dataDate: '2019-04-21',
    dataSource:
      'OpenStreetMap extract of central Helsinki shipped with pyrosm 0.29.1 (newest object 21 April 2019)',
    places: [
      { name: 'Central Station', lat: 60.17095, lon: 24.9413 },
      { name: 'Market Square', lat: 60.16755, lon: 24.95225 },
      { name: 'Senate Square', lat: 60.16925, lon: 24.95215 },
      { name: 'Kamppi', lat: 60.16865, lon: 24.93655 },
      { name: 'Old Church Park', lat: 60.16595, lon: 24.93765 },
    ],
  },
];

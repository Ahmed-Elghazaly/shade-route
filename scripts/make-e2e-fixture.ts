/**
 * Make e2e/fixtures/mini-overpass.json: a 300 m square of the Helsinki extract
 * in Overpass JSON form, for the browser test that loads "your own area".
 *
 *   node scripts/make-e2e-fixture.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

import { readPbf } from '../src/osm/pbf.ts';

const osm = await readPbf(readFileSync('data/source/helsinki/Helsinki.osm.pbf'), (b) => inflateSync(b));
const [w, s, e, n] = [24.944, 60.1665, 24.9495, 60.1693];
const inside = (id: number): boolean => {
  const p = osm.nodes.get(id);
  return p !== undefined && p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n;
};
const ways = osm.ways.filter((x) => x.refs.some(inside) && (x.tags.building ?? x.tags.highway));
const ids = new Set(ways.flatMap((x) => x.refs));
const elements = [
  ...[...ids].flatMap((id) => {
    const p = osm.nodes.get(id);
    return p ? [{ type: 'node', id, lat: p.lat, lon: p.lon }] : [];
  }),
  ...ways.map((x) => ({ type: 'way', id: x.id, nodes: x.refs, tags: x.tags })),
];
writeFileSync(
  'e2e/fixtures/mini-overpass.json',
  JSON.stringify({
    version: 0.6,
    generator: 'scripts/make-e2e-fixture.ts from the bundled Helsinki extract',
    bounds: { minlat: s, minlon: w, maxlat: n, maxlon: e },
    elements,
  }) + '\n',
);
console.info(`${elements.length} elements`);

/**
 * Build the bundled areas: read each OSM extract, check its checksum, and write
 * src/data/<id>.json plus a summary in data/build-report.json.
 *
 *   npm run data:build
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

import { buildArea } from '../src/osm/buildArea.ts';
import { readOverpassJson } from '../src/osm/overpass.ts';
import { readPbf } from '../src/osm/pbf.ts';
import { AREAS } from './areas.ts';

const report: Record<string, unknown> = {};
for (const source of AREAS) {
  const bytes = readFileSync(source.file);
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== source.sha256)
    throw new Error(`${source.file}: checksum ${sha} does not match ${source.sha256}`);
  const osm = source.file.endsWith('.pbf')
    ? await readPbf(bytes, (b) => inflateSync(b))
    : readOverpassJson(JSON.parse(bytes.toString('utf8')) as unknown);
  const area = buildArea(osm, source);
  const json = JSON.stringify(area);
  writeFileSync(`src/data/${source.id}.json`, json + '\n');
  report[source.id] = { file: source.file, sha256: sha, bytes: json.length, ...area.stats };
  console.info(
    `${source.id}: ${area.stats.buildings} buildings, ${area.stats.walkEdges} walk edges, ${json.length} bytes`,
  );
}
writeFileSync('data/build-report.json', JSON.stringify(report, null, 2) + '\n');

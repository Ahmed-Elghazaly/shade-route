/**
 * Areas people bring themselves: an OSM PBF extract or an Overpass JSON file,
 * or (outside the sandboxed demo) a download straight from the Overpass API.
 * The same builder as the bundled areas runs in the browser.
 */
import type { AreaData } from '../area/types.ts';
import { LocalFrame } from '../geo/enu.ts';
import { buildArea } from '../osm/buildArea.ts';
import { readOverpassJson } from '../osm/overpass.ts';
import { readPbf } from '../osm/pbf.ts';
import type { OsmData } from '../osm/types.ts';

/** Main public Overpass API instance (https://wiki.openstreetmap.org/wiki/Overpass_API). */
export const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

/** Largest radius offered for a download, metres; bigger areas get slow to plan in a browser. */
export const MAX_RADIUS = 1200;

async function inflateBrowser(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The Overpass QL query for everything the app uses inside a bounding box (south, west, north, east). */
export function overpassQuery(s: number, w: number, n: number, e: number): string {
  const bb = `${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)}`;
  return [
    '[out:json][timeout:90];',
    '(',
    `  way["building"](${bb});`,
    `  way["building:part"](${bb});`,
    `  relation["building"](${bb});`,
    `  relation["building:part"](${bb});`,
    `  way["highway"](${bb});`,
    `  way["leisure"~"^(park|garden|playground|pitch)$"](${bb});`,
    `  way["landuse"~"^(grass|forest|meadow|village_green|recreation_ground|cemetery)$"](${bb});`,
    `  way["natural"~"^(water|wood|scrub|coastline)$"](${bb});`,
    `  relation["type"="multipolygon"]["natural"~"^(water|wood)$"](${bb});`,
    `  relation["type"="multipolygon"]["leisure"="park"](${bb});`,
    ');',
    '(._;>;);',
    'out body;',
  ].join('\n');
}

/** Bounding box [minLon, minLat, maxLon, maxLat] of a circle on the ground. */
export function boxAround(lat: number, lon: number, radius: number): [number, number, number, number] {
  const frame = new LocalFrame({ lat, lon });
  const sw = frame.toLatLon(-radius, -radius);
  const ne = frame.toLatLon(radius, radius);
  return [sw.lon, sw.lat, ne.lon, ne.lat];
}

export interface ImportOptions {
  readonly name: string;
  readonly timeZone: string;
  readonly elevation?: number;
  readonly clip?: readonly [number, number, number, number];
}

export function areaFromOsm(osm: OsmData, opts: ImportOptions, source: string): AreaData {
  const date = osm.timestamp?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
  const area = buildArea(osm, {
    id: 'custom',
    name: opts.name,
    timeZone: opts.timeZone,
    elevation: opts.elevation ?? 0,
    ...(opts.clip ? { clip: opts.clip } : {}),
    dataDate: date,
    dataSource: source,
  });
  if (area.edges.length === 0) throw new Error('No walkable streets or paths in this data.');
  return area;
}

/** Read a dropped or chosen file. */
export async function areaFromFile(file: File, opts: Omit<ImportOptions, 'clip'>): Promise<AreaData> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let osm: OsmData;
  // PBF files start with a 4-byte length and then the BlobHeader string "OSMHeader".
  const head = new TextDecoder().decode(bytes.subarray(0, 32));
  if (head.includes('OSMHeader')) {
    osm = await readPbf(bytes, inflateBrowser);
  } else {
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error('This file is neither an .osm.pbf extract nor Overpass JSON.');
    }
    osm = readOverpassJson(json);
  }
  const bounds = osm.bounds ?? boundsOfNodes(osm);
  return areaFromOsm(osm, { ...opts, clip: bounds }, `OpenStreetMap data from the file ${file.name}`);
}

function boundsOfNodes(osm: OsmData): [number, number, number, number] {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const node of osm.nodes.values()) {
    w = Math.min(w, node.lon);
    e = Math.max(e, node.lon);
    s = Math.min(s, node.lat);
    n = Math.max(n, node.lat);
  }
  if (!Number.isFinite(w)) throw new Error('The file has no map data.');
  return [w, s, e, n];
}

/** Download an area from the Overpass API. */
export async function areaFromOverpass(
  lat: number,
  lon: number,
  radius: number,
  opts: Omit<ImportOptions, 'clip'>,
  signal?: AbortSignal,
): Promise<AreaData> {
  const box = boxAround(lat, lon, Math.min(radius, MAX_RADIUS));
  const query = overpassQuery(box[1], box[0], box[3], box[2]);
  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    body: new URLSearchParams({ data: query }),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`The Overpass API answered ${res.status} ${res.statusText}.`);
  const osm = readOverpassJson(await res.json());
  return areaFromOsm(osm, { ...opts, clip: box }, `OpenStreetMap data downloaded from the Overpass API`);
}

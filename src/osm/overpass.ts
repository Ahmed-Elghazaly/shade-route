/**
 * Reader for Overpass API JSON (`[out:json]` with `out body` or `out meta`),
 * the format overpass-turbo exports as "raw OSM data".
 */
import type { MemberType, OsmData, OsmNode, OsmRelation, OsmWay, Tags } from './types.ts';

interface OverpassElement {
  type?: unknown;
  id?: unknown;
  lat?: unknown;
  lon?: unknown;
  nodes?: unknown;
  members?: unknown;
  tags?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function tagsOf(v: unknown): Tags {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === 'string') out[k] = val;
  return out;
}

export function readOverpassJson(json: unknown): OsmData {
  if (!isRecord(json) || !Array.isArray(json.elements)) {
    throw new Error('Not Overpass JSON: expected an object with an "elements" list');
  }
  const nodes = new Map<number, OsmNode>();
  const ways: OsmWay[] = [];
  const relations: OsmRelation[] = [];
  for (const el of json.elements as OverpassElement[]) {
    if (!isRecord(el) || typeof el.id !== 'number') continue;
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      const tags = tagsOf(el.tags);
      nodes.set(el.id, {
        id: el.id,
        lat: el.lat,
        lon: el.lon,
        ...(Object.keys(tags).length ? { tags } : {}),
      });
    } else if (el.type === 'way' && Array.isArray(el.nodes)) {
      ways.push({
        id: el.id,
        refs: el.nodes.filter((n): n is number => typeof n === 'number'),
        tags: tagsOf(el.tags),
      });
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      const members = (el.members as unknown[]).flatMap((m) => {
        if (!isRecord(m) || typeof m.ref !== 'number') return [];
        const type = m.type;
        if (type !== 'node' && type !== 'way' && type !== 'relation') return [];
        const t: MemberType = type;
        return [{ type: t, ref: m.ref, role: typeof m.role === 'string' ? m.role : '' }];
      });
      relations.push({ id: el.id, members, tags: tagsOf(el.tags) });
    }
  }
  let bounds: [number, number, number, number] | undefined;
  const b = json.bounds;
  if (isRecord(b) && [b.minlon, b.minlat, b.maxlon, b.maxlat].every((v) => typeof v === 'number')) {
    bounds = [b.minlon, b.minlat, b.maxlon, b.maxlat] as [number, number, number, number];
  }
  const osm3s = json.osm3s;
  const timestamp =
    isRecord(osm3s) && typeof osm3s.timestamp_osm_base === 'string' ? osm3s.timestamp_osm_base : undefined;
  return { nodes, ways, relations, ...(bounds ? { bounds } : {}), ...(timestamp ? { timestamp } : {}) };
}

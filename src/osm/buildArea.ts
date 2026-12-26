/**
 * Turn raw OpenStreetMap data into an {@link AreaData}: buildings with heights,
 * the walking network, and a few context layers. Runs in Node (scripts/build-area.ts)
 * and in the browser, for areas people load themselves.
 */
import type { AreaBuilding, AreaData, AreaEdge, AreaPlace, AreaStats, EdgeKind } from '../area/types.ts';
import { LocalFrame } from '../geo/enu.ts';
import {
  bboxOf,
  interiorPoint,
  orientPolygon,
  pointInPolygon,
  polygonArea,
  ringCentroid,
} from '../geo/polygon.ts';
import {
  buildingKind,
  DEFAULT_HEIGHT,
  type HeightSource,
  isBuildingLike,
  median,
  taggedHeight,
} from './heights.ts';
import { assembleRings } from './rings.ts';
import type { OsmData, OsmWay, Tags } from './types.ts';

export interface AreaConfig {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly elevation: number;
  /** Only keep features inside [minLon, minLat, maxLon, maxLat]; defaults to the file's bounds. */
  readonly clip?: readonly [number, number, number, number];
  readonly places?: readonly { readonly name: string; readonly lat: number; readonly lon: number }[];
  readonly dataDate: string;
  readonly dataSource: string;
}

/** Radius within which tagged buildings inform an untagged one's estimated height. */
export const NEIGHBOUR_RADIUS = 150;
/** Fewest tagged neighbours needed before their median is trusted. */
export const NEIGHBOUR_MIN = 4;

const round2 = (v: number): number => Math.round(v * 100) / 100;

const HIGHWAY_KIND: Readonly<Record<string, EdgeKind>> = {
  footway: 'footway',
  sidewalk: 'footway',
  crossing: 'footway',
  corridor: 'footway',
  cycleway: 'path',
  bridleway: 'path',
  path: 'path',
  track: 'path',
  pedestrian: 'pedestrian',
  living_street: 'pedestrian',
  steps: 'steps',
  residential: 'street',
  unclassified: 'street',
  road: 'street',
  tertiary: 'street',
  tertiary_link: 'street',
  secondary: 'main-road',
  secondary_link: 'main-road',
  primary: 'main-road',
  primary_link: 'main-road',
  trunk: 'main-road',
  trunk_link: 'main-road',
  service: 'service',
};

/** Whether a way can be walked, and as what kind of edge. */
export function walkKind(tags: Tags): EdgeKind | undefined {
  const hw = tags.highway;
  if (hw === undefined) return undefined;
  const kind = HIGHWAY_KIND[hw];
  if (kind === undefined) return undefined;
  const foot = tags.foot;
  const footOk = foot === 'yes' || foot === 'designated' || foot === 'permissive';
  if (foot === 'no' || foot === 'use_sidepath') return undefined;
  const access = tags.access;
  if ((access === 'no' || access === 'private') && !footOk) return undefined;
  // Trunk roads are walkable only where a sidewalk or explicit foot access is mapped.
  if (
    (hw === 'trunk' || hw === 'trunk_link') &&
    !footOk &&
    !/yes|both|left|right/.test(tags.sidewalk ?? '')
  ) {
    return undefined;
  }
  if (tags.area === 'yes' && kind !== 'pedestrian') return undefined;
  return kind;
}

/** Roofed, tunnelled or indoor ways, which are shaded whatever the sun does. */
export function isCovered(tags: Tags): boolean {
  const covered = tags.covered;
  const tunnel = tags.tunnel;
  return (
    covered === 'yes' ||
    covered === 'arcade' ||
    covered === 'colonnade' ||
    tunnel === 'yes' ||
    tunnel === 'building_passage' ||
    tags.indoor === 'yes' ||
    tags.highway === 'corridor'
  );
}

const isPark = (t: Tags): boolean =>
  /^(park|garden|playground|pitch|recreation_ground|common)$/.test(t.leisure ?? '') ||
  /^(grass|forest|meadow|village_green|recreation_ground|cemetery|allotments)$/.test(t.landuse ?? '') ||
  /^(wood|scrub|grassland|heath)$/.test(t.natural ?? '');

const isWater = (t: Tags): boolean =>
  t.natural === 'water' || t.waterway === 'riverbank' || /^(reservoir|basin)$/.test(t.landuse ?? '');

interface RawBuilding {
  osm: string;
  rings: number[][];
  tags: Tags;
  part: boolean;
  area: number;
  centroid: [number, number];
}

export function buildArea(data: OsmData, config: AreaConfig): AreaData {
  const clip = config.clip ?? data.bounds;
  if (!clip) throw new Error('No bounds: pass a clip box or use a file with a bounding box');
  const [minLon, minLat, maxLon, maxLat] = clip;
  const frame = new LocalFrame({ lat: round7((minLat + maxLat) / 2), lon: round7((minLon + maxLon) / 2) });
  const [bx0, by0] = frame.toLocal(minLat, minLon);
  const [bx1, by1] = frame.toLocal(maxLat, maxLon);
  const [bx2, by2] = frame.toLocal(maxLat, minLon);
  const [bx3, by3] = frame.toLocal(minLat, maxLon);
  const bounds: [number, number, number, number] = [
    round2(Math.max(bx0, bx2)),
    round2(Math.max(by0, by3)),
    round2(Math.min(bx1, bx3)),
    round2(Math.min(by1, by2)),
  ];
  const inBounds = (x: number, y: number): boolean =>
    x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3];

  const projected = new Map<number, [number, number]>();
  const xy = (id: number): [number, number] | undefined => {
    let p = projected.get(id);
    if (p) return p;
    const n = data.nodes.get(id);
    if (!n) return undefined;
    const [x, y] = frame.toLocal(n.lat, n.lon);
    p = [round2(x), round2(y)];
    projected.set(id, p);
    return p;
  };
  /** Closed node chain to a ring, or undefined if any node is missing. */
  const ringOf = (refs: readonly number[]): number[] | undefined => {
    if (refs.length < 4 || refs[0] !== refs[refs.length - 1]) return undefined;
    const out: number[] = [];
    for (let i = 0; i < refs.length - 1; i++) {
      const p = xy(refs[i] as number);
      if (!p) return undefined;
      if (out.length >= 2 && out[out.length - 2] === p[0] && out[out.length - 1] === p[1]) continue;
      out.push(p[0], p[1]);
    }
    return out.length >= 6 ? out : undefined;
  };

  const wayById = new Map<number, OsmWay>();
  for (const w of data.ways) wayById.set(w.id, w);

  /** Polygons of a multipolygon relation: outer rings with their holes. */
  const relationPolygons = (
    members: readonly { type: string; ref: number; role: string }[],
  ): number[][][] => {
    const outerChains: number[][] = [];
    const innerChains: number[][] = [];
    for (const m of members) {
      if (m.type !== 'way') continue;
      const w = wayById.get(m.ref);
      if (!w) continue;
      (m.role === 'inner' ? innerChains : outerChains).push([...w.refs]);
    }
    const outers = assembleRings(outerChains)
      .map(ringOf)
      .filter((r): r is number[] => r !== undefined);
    const inners = assembleRings(innerChains)
      .map(ringOf)
      .filter((r): r is number[] => r !== undefined);
    const polys = outers.map((o) => [o]);
    for (const inner of inners) {
      const c = ringCentroid(inner);
      const host = polys.find((p) => pointInPolygon(c[0], c[1], [p[0] as number[]]));
      host?.push(inner);
    }
    return polys.map((p) => orientPolygon(p));
  };

  // --- Buildings and parts -------------------------------------------------
  const raw: RawBuilding[] = [];
  const addRaw = (osm: string, poly: number[][], tags: Tags, part: boolean): void => {
    const area = polygonArea(poly);
    if (area < 2) return; // slivers and mapping errors
    const centroid = interiorPoint(poly);
    if (!inBounds(centroid[0], centroid[1])) return;
    raw.push({ osm, rings: poly, tags, part, area, centroid });
  };
  const parks: number[][][] = [];
  const water: number[][][] = [];
  const coast: number[][] = [];
  for (const w of data.ways) {
    const kind = isBuildingLike(w.tags);
    const closed = w.refs.length >= 4 && w.refs[0] === w.refs[w.refs.length - 1];
    if (kind && closed) {
      const ring = ringOf(w.refs);
      if (ring) addRaw(`w${w.id}`, orientPolygon([ring]), w.tags, kind === 'part');
    } else if (closed && (isPark(w.tags) || isWater(w.tags))) {
      const ring = ringOf(w.refs);
      if (ring) (isWater(w.tags) ? water : parks).push(orientPolygon([ring]));
    } else if (w.tags.natural === 'coastline') {
      const line = chainLine(w.refs, xy);
      if (line.length >= 4) coast.push(line);
    }
  }
  for (const r of data.relations) {
    const type = r.tags.type;
    if (type !== 'multipolygon' && type !== 'building') continue;
    const kind = isBuildingLike(r.tags);
    if (kind && type === 'multipolygon') {
      for (const poly of relationPolygons(r.members)) addRaw(`r${r.id}`, poly, r.tags, kind === 'part');
    } else if (type === 'multipolygon' && (isPark(r.tags) || isWater(r.tags))) {
      for (const poly of relationPolygons(r.members)) (isWater(r.tags) ? water : parks).push(poly);
    }
  }

  // Simple 3D Buildings: when parts are mapped, they replace the outline.
  const outlines = raw.filter((b) => !b.part);
  const parts = raw.filter((b) => b.part);
  const replaced = new Set<RawBuilding>();
  const outlineBoxes = outlines.map((b) => bboxOf(b.rings));
  for (const p of parts) {
    const [px, py] = p.centroid;
    outlines.forEach((o, i) => {
      const bb = outlineBoxes[i] as [number, number, number, number];
      if (px < bb[0] || px > bb[2] || py < bb[1] || py > bb[3]) return;
      if (pointInPolygon(px, py, o.rings)) replaced.add(o);
    });
  }
  const kept = raw.filter((b) => !replaced.has(b));

  // --- Heights --------------------------------------------------------------
  interface Sized {
    b: RawBuilding;
    height?: number;
    minHeight: number;
    source?: HeightSource;
  }
  const sized: Sized[] = kept.map((b) => {
    const t = taggedHeight(b.tags);
    return {
      b,
      minHeight: t.minHeight,
      ...(t.height !== undefined ? { height: t.height } : {}),
      ...(t.source ? { source: t.source } : {}),
    };
  });
  // Grid of tagged, ordinary buildings, for the neighbour estimate.
  const cell = NEIGHBOUR_RADIUS;
  const grid = new Map<string, Sized[]>();
  for (const s of sized) {
    if (s.height === undefined || buildingKind(s.b.tags) !== 'general') continue;
    const key = `${Math.floor(s.b.centroid[0] / cell)},${Math.floor(s.b.centroid[1] / cell)}`;
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push(s);
  }
  for (const s of sized) {
    if (s.height !== undefined) continue;
    const kind = buildingKind(s.b.tags);
    if (kind === 'general') {
      const [cx, cy] = s.b.centroid;
      const gx = Math.floor(cx / cell);
      const gy = Math.floor(cy / cell);
      const near: number[] = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const n of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
            if (Math.hypot(n.b.centroid[0] - cx, n.b.centroid[1] - cy) <= NEIGHBOUR_RADIUS) {
              near.push(n.height as number);
            }
          }
        }
      }
      if (near.length >= NEIGHBOUR_MIN) {
        s.height = Math.round(median(near) * 2) / 2;
        s.source = 'neighbours';
        continue;
      }
    }
    s.height = DEFAULT_HEIGHT[kind];
    s.source = 'type';
  }

  const buildings: AreaBuilding[] = sized.map((s) => {
    const name = s.b.tags.name;
    const height = round2(s.height as number);
    return {
      osm: s.b.osm,
      rings: s.b.rings,
      height,
      minHeight: round2(Math.min(s.minHeight, height)),
      source: s.source as HeightSource,
      ...(name ? { name } : {}),
    };
  });

  // --- Walking network --------------------------------------------------------
  const network = buildNetwork(data.ways, xy, inBounds);

  const places: AreaPlace[] = (config.places ?? []).map((p) => {
    const [x, y] = frame.toLocal(p.lat, p.lon);
    return { name: p.name, x: round2(x), y: round2(y) };
  });

  const zero = (): Record<HeightSource, number> => ({ height: 0, levels: 0, neighbours: 0, type: 0 });
  const bySource = zero();
  const areaBySource = zero();
  for (const b of buildings) {
    bySource[b.source] += 1;
    areaBySource[b.source] += Math.round(polygonArea(b.rings));
  }
  const stats: AreaStats = {
    buildings: buildings.length,
    bySource,
    areaBySource,
    parts: parts.filter((p) => kept.includes(p)).length,
    outlinesReplacedByParts: replaced.size,
    walkEdges: network.edges.length,
    walkLengthM: Math.round(network.edges.reduce((s, e) => s + lineLength(e.line), 0)),
    droppedComponents: network.droppedComponents,
  };

  return {
    format: 1,
    id: config.id,
    name: config.name,
    timeZone: config.timeZone,
    origin: frame.origin,
    elevation: config.elevation,
    bounds,
    dataDate: config.dataDate,
    dataSource: config.dataSource,
    buildings,
    nodes: network.nodes,
    edges: network.edges,
    parks,
    water,
    coast,
    places,
    stats,
  };
}

const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

function chainLine(refs: readonly number[], xy: (id: number) => [number, number] | undefined): number[] {
  const out: number[] = [];
  for (const r of refs) {
    const p = xy(r);
    if (p) out.push(p[0], p[1]);
  }
  return out;
}

export function lineLength(line: readonly number[]): number {
  let s = 0;
  for (let i = 2; i < line.length; i += 2) {
    s += Math.hypot(
      (line[i] as number) - (line[i - 2] as number),
      (line[i + 1] as number) - (line[i - 1] as number),
    );
  }
  return s;
}

/**
 * The walking graph: every walkable way split at the nodes it shares with
 * other walkable ways, keeping only the largest connected piece (isolated
 * fragments at the edge of the extract can't be reached anyway).
 */
function buildNetwork(
  ways: readonly OsmWay[],
  xy: (id: number) => [number, number] | undefined,
  inBounds: (x: number, y: number) => boolean,
): { nodes: number[]; edges: AreaEdge[]; droppedComponents: number } {
  const walk: { way: OsmWay; kind: EdgeKind; refs: number[] }[] = [];
  for (const way of ways) {
    const kind = walkKind(way.tags);
    if (!kind) continue;
    // Break the way wherever a node is missing or outside the area.
    let run: number[] = [];
    const flush = (): void => {
      if (run.length >= 2) walk.push({ way, kind, refs: run });
      run = [];
    };
    for (const id of way.refs) {
      const p = xy(id);
      if (p && inBounds(p[0], p[1])) run.push(id);
      else flush();
    }
    flush();
  }
  const uses = new Map<number, number>();
  for (const w of walk) {
    w.refs.forEach((id, i) => {
      const endpoint = i === 0 || i === w.refs.length - 1;
      uses.set(id, (uses.get(id) ?? 0) + (endpoint ? 2 : 1));
    });
    // A closed loop (a footway round a square) needs a second junction to become two edges.
    if (w.refs.length >= 4 && w.refs[0] === w.refs[w.refs.length - 1]) {
      const mid = w.refs[w.refs.length >> 1] as number;
      uses.set(mid, (uses.get(mid) ?? 0) + 2);
    }
  }
  const nodeIndex = new Map<number, number>();
  const nodeXY: number[] = [];
  const indexOf = (id: number): number => {
    let i = nodeIndex.get(id);
    if (i === undefined) {
      i = nodeXY.length / 2;
      nodeIndex.set(id, i);
      const p = xy(id) as [number, number];
      nodeXY.push(p[0], p[1]);
    }
    return i;
  };
  const edges: AreaEdge[] = [];
  for (const w of walk) {
    let start = 0;
    for (let i = 1; i < w.refs.length; i++) {
      const id = w.refs[i] as number;
      if (i < w.refs.length - 1 && (uses.get(id) ?? 0) < 2) continue;
      const seg = w.refs.slice(start, i + 1);
      const line: number[] = [];
      for (const r of seg) {
        const p = xy(r) as [number, number];
        if (line.length >= 2 && line[line.length - 2] === p[0] && line[line.length - 1] === p[1]) continue;
        line.push(p[0], p[1]);
      }
      if (line.length >= 4 && (seg[0] as number) !== id) {
        const name = w.way.tags.name;
        edges.push({
          from: indexOf(seg[0] as number),
          to: indexOf(id),
          line,
          kind: w.kind,
          ...(isCovered(w.way.tags) ? { covered: true } : {}),
          ...(name ? { name } : {}),
          osm: `w${w.way.id}`,
        });
      }
      start = i;
    }
  }

  // Keep the largest connected component.
  const parent = Array.from({ length: nodeXY.length / 2 }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  for (const e of edges) parent[find(e.from)] = find(e.to);
  const size = new Map<number, number>();
  for (const e of edges) {
    const r = find(e.from);
    size.set(r, (size.get(r) ?? 0) + lineLength(e.line));
  }
  let bestRoot = -1;
  let best = -1;
  for (const [r, s] of size) {
    if (s > best) {
      best = s;
      bestRoot = r;
    }
  }
  const keptEdges = edges.filter((e) => find(e.from) === bestRoot);
  // Renumber nodes densely.
  const remap = new Map<number, number>();
  const nodes: number[] = [];
  const remapped = keptEdges.map((e) => {
    const map = (i: number): number => {
      let j = remap.get(i);
      if (j === undefined) {
        j = nodes.length / 2;
        remap.set(i, j);
        nodes.push(nodeXY[2 * i] as number, nodeXY[2 * i + 1] as number);
      }
      return j;
    };
    return { ...e, from: map(e.from), to: map(e.to) };
  });
  return { nodes, edges: remapped, droppedComponents: size.size - 1 };
}

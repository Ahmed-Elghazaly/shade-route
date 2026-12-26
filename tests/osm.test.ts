import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { buildArea, isCovered, walkKind } from '../src/osm/buildArea.ts';
import {
  buildingKind,
  isBuildingLike,
  median,
  parseLength,
  parseLevels,
  taggedHeight,
} from '../src/osm/heights.ts';
import { readOverpassJson } from '../src/osm/overpass.ts';
import { readPbf } from '../src/osm/pbf.ts';
import { ProtoReader } from '../src/osm/protobuf.ts';
import { assembleRings } from '../src/osm/rings.ts';
import type { OsmData, OsmNode, OsmWay, Tags } from '../src/osm/types.ts';

describe('protocol buffers', () => {
  it('reads varints, zig-zag and 64-bit values exactly', () => {
    const r = new ProtoReader(
      Uint8Array.from([0x96, 0x01, 0x03, 0x04, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x0f]),
    );
    expect(r.varint()).toBe(150);
    expect(r.svarint()).toBe(-2);
    expect(r.svarint()).toBe(2);
    expect(r.varint()).toBe(Number.MAX_SAFE_INTEGER); // 2^53 - 1, the largest exact value
    expect(() => new ProtoReader(Uint8Array.from([0x80])).varint()).toThrow('Truncated');
  });
});

describe('PBF reader', () => {
  it('reads the bundled Helsinki extract: same counts as pyosmium 4', async () => {
    const d = await readPbf(readFileSync('data/source/helsinki/Helsinki.osm.pbf'), (b) => inflateSync(b));
    // Counts from pyosmium's SimpleHandler on the same file.
    expect(d.nodes.size).toBe(24260);
    expect([...d.nodes.values()].filter((n) => n.tags).length).toBe(8106);
    expect(d.ways.length).toBe(5130);
    expect(d.relations.length).toBe(620);
    expect(d.writer).toBe('0.47');
    const w = d.ways.find((x) => x.id === 4253124);
    expect(w?.tags['addr:street']).toBe('Unioninkatu');
    expect(w?.refs.slice(0, 3)).toEqual([25469846, 6055299281, 25469881]);
    const n = d.nodes.get(25469846);
    expect(n?.lat).toBeCloseTo(60.1699932, 7);
    expect(n?.lon).toBeCloseTo(24.9512088, 7);
    expect(d.bounds?.map((v) => Math.round(v * 1e7) / 1e7)).toEqual([
      24.9351763, 60.164155, 24.9534146, 60.179113,
    ]);
  });

  it('rejects files that are cut short', async () => {
    const bytes = readFileSync('data/source/helsinki/Helsinki.osm.pbf').subarray(0, 2);
    await expect(readPbf(bytes, (b) => inflateSync(b))).rejects.toThrow('Truncated');
  });
});

describe('Overpass JSON reader', () => {
  it('reads nodes, ways, relations, bounds and the data timestamp', () => {
    const d = readOverpassJson({
      osm3s: { timestamp_osm_base: '2026-12-01T10:00:00Z' },
      bounds: { minlat: 30, minlon: 31, maxlat: 30.01, maxlon: 31.01 },
      elements: [
        { type: 'node', id: 1, lat: 30.001, lon: 31.001, tags: { natural: 'tree' } },
        { type: 'node', id: 2, lat: 30.002, lon: 31.002 },
        { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'footway' } },
        {
          type: 'relation',
          id: 20,
          members: [{ type: 'way', ref: 10, role: 'outer' }, { type: 'bad' }],
          tags: {},
        },
        { type: 'node', id: 'nonsense' },
      ],
    });
    expect(d.nodes.size).toBe(2);
    expect(d.nodes.get(1)?.tags).toEqual({ natural: 'tree' });
    expect(d.ways[0]?.refs).toEqual([1, 2]);
    expect(d.relations[0]?.members).toEqual([{ type: 'way', ref: 10, role: 'outer' }]);
    expect(d.bounds).toEqual([31, 30, 31.01, 30.01]);
    expect(d.timestamp).toBe('2026-12-01T10:00:00Z');
    expect(() => readOverpassJson({ foo: 1 })).toThrow('Not Overpass JSON');
  });
});

describe('heights from tags', () => {
  it('parses the length formats mappers use', () => {
    expect(parseLength('12')).toBe(12);
    expect(parseLength('12.5 m')).toBe(12.5);
    expect(parseLength('12,5')).toBe(12.5);
    expect(parseLength('~ 20')).toBe(20);
    expect(parseLength('40 ft')).toBeCloseTo(12.192, 6);
    expect(parseLength("40'")).toBeCloseTo(12.192, 6);
    expect(parseLength('12\'6"')).toBeCloseTo(3.81, 6);
    expect(parseLength('350 cm')).toBe(3.5);
    expect(parseLength('15;18')).toBe(15);
    for (const bad of ['tall', '-3', '5000', '', undefined]) expect(parseLength(bad)).toBeUndefined();
    expect(parseLevels('5')).toBe(5);
    expect(parseLevels('3;4')).toBe(3);
    expect(parseLevels('2,5')).toBe(2.5);
    expect(parseLevels('many')).toBeUndefined();
    expect(parseLevels(undefined)).toBeUndefined();
  });

  it('follows Simple 3D Buildings: height first, then levels and roof levels', () => {
    expect(taggedHeight({ building: 'yes', height: '20', 'building:levels': '3' })).toEqual({
      height: 20,
      minHeight: 0,
      source: 'height',
    });
    expect(taggedHeight({ building: 'yes', 'building:levels': '5', 'roof:levels': '1' })).toEqual({
      height: 18,
      minHeight: 0,
      source: 'levels',
    });
    expect(taggedHeight({ building: 'yes', 'building:levels': '4', 'roof:height': '2.5' }).height).toBe(14.5);
    expect(taggedHeight({ 'building:part': 'yes', height: '30', min_height: '12' }).minHeight).toBe(12);
    expect(
      taggedHeight({ 'building:part': 'yes', 'building:levels': '8', 'building:min_level': '3' }),
    ).toEqual({
      height: 24,
      minHeight: 9,
      source: 'levels',
    });
    // A canopy with no underside tagged is a 1 m slab at its top.
    expect(taggedHeight({ building: 'roof', height: '5' }).minHeight).toBe(4);
    expect(taggedHeight({ building: 'roof' })).toEqual({ minHeight: 3 });
    expect(taggedHeight({ building: 'carport', 'building:levels': '1' }).minHeight).toBe(2);
    expect(taggedHeight({ building: 'yes' })).toEqual({ minHeight: 0 });
  });

  it('classifies buildings and skips what is not one', () => {
    expect(buildingKind({ building: 'garage' })).toBe('small');
    expect(buildingKind({ building: 'detached' })).toBe('house');
    expect(buildingKind({ building: 'mosque' })).toBe('tall-hall');
    expect(buildingKind({ 'building:part': 'yes' })).toBe('general');
    expect(isBuildingLike({ building: 'yes' })).toBe('building');
    expect(isBuildingLike({ 'building:part': 'roof' })).toBe('part');
    expect(isBuildingLike({ building: 'no' })).toBeUndefined();
    expect(isBuildingLike({ building: 'yes', layer: '-1' })).toBeUndefined();
    expect(isBuildingLike({ building: 'yes', location: 'underground' })).toBeUndefined();
    expect(isBuildingLike({ highway: 'footway' })).toBeUndefined();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
});

describe('walkable ways', () => {
  it('knows which ways can be walked', () => {
    expect(walkKind({ highway: 'footway' })).toBe('footway');
    expect(walkKind({ highway: 'primary' })).toBe('main-road');
    expect(walkKind({ highway: 'motorway' })).toBeUndefined();
    expect(walkKind({ highway: 'trunk' })).toBeUndefined();
    expect(walkKind({ highway: 'trunk', sidewalk: 'both' })).toBe('main-road');
    expect(walkKind({ highway: 'service', access: 'private' })).toBeUndefined();
    expect(walkKind({ highway: 'service', access: 'private', foot: 'yes' })).toBe('service');
    expect(walkKind({ highway: 'cycleway', foot: 'no' })).toBeUndefined();
    expect(walkKind({ highway: 'residential', area: 'yes' })).toBeUndefined();
    expect(walkKind({ building: 'yes' })).toBeUndefined();
    expect(isCovered({ highway: 'footway', covered: 'arcade' })).toBe(true);
    expect(isCovered({ highway: 'footway', tunnel: 'building_passage' })).toBe(true);
    expect(isCovered({ highway: 'corridor' })).toBe(true);
    expect(isCovered({ highway: 'footway' })).toBe(false);
  });
});

describe('multipolygon rings', () => {
  it('joins ways end to end, reversing where needed, and drops open chains', () => {
    const rings = assembleRings([
      [1, 2, 3],
      [5, 4, 3],
      [5, 6, 1],
      [10, 11],
    ]);
    expect(rings).toHaveLength(1);
    const ring = rings[0] as number[];
    expect(ring[0]).toBe(ring[ring.length - 1]);
    expect([...new Set(ring)].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ring).toHaveLength(7);
  });
});

/** A small synthetic town on a 0.0001-degree grid around (60, 25). */
function town(): OsmData {
  const nodes = new Map<number, OsmNode>();
  const ways: OsmWay[] = [];
  let id = 1;
  const node = (dx: number, dy: number): number => {
    const n = id++;
    nodes.set(n, { id: n, lat: 60 + dy * 1e-4, lon: 25 + dx * 2e-4 });
    return n;
  };
  const way = (refs: number[], tags: Tags): void => {
    ways.push({ id: id++, refs, tags });
  };
  const square = (x: number, y: number, s: number, tags: Tags): void => {
    const a = node(x, y);
    way([a, node(x + s, y), node(x + s, y + s), node(x, y + s), a], tags);
  };
  // A street grid: three east-west streets crossed by three north-south ones.
  const grid: number[][] = [];
  for (let i = 0; i < 3; i++) grid.push([0, 1, 2].map((j) => node(j * 10, i * 10)));
  for (let i = 0; i < 3; i++) way(grid[i] as number[], { highway: 'residential', name: `Row ${i}` });
  for (let j = 0; j < 3; j++)
    way(
      [0, 1, 2].map((i) => grid[i]?.[j] as number),
      { highway: 'footway' },
    );
  // An island path nobody can reach.
  way([node(40, 40), node(41, 41)], { highway: 'footway' });
  // A closed footway loop touching the grid at one node.
  const g00 = grid[0]?.[0] as number;
  way([g00, node(-3, 0), node(-3, -3), node(0, -3), g00], { highway: 'footway' });
  // Buildings: tagged ones, untagged ones, an outline with parts.
  for (let k = 0; k < 5; k++) square(1 + k, 1, 0.5, { building: 'yes', 'building:levels': String(4 + k) });
  square(1, 3, 0.5, { building: 'yes' });
  square(1, 5, 0.5, { building: 'garage' });
  square(12, 12, 4, { building: 'yes', height: '40' });
  square(13, 13, 1, { 'building:part': 'yes', height: '60' });
  square(30, 30, 0.5, { building: 'yes' });
  return { nodes, ways, relations: [], bounds: [24.999, 59.999, 25.01, 60.006] };
}

describe('building an area', () => {
  const area = buildArea(town(), {
    id: 't',
    name: 'Test town',
    timeZone: 'Europe/Helsinki',
    elevation: 5,
    dataDate: '2026-12-20',
    dataSource: 'synthetic',
    places: [{ name: 'Corner', lat: 60, lon: 25 }],
  });

  it('estimates untagged heights from tagged neighbours, or a default far from any', () => {
    const bySource = area.stats.bySource;
    expect(bySource.levels).toBe(5);
    const nearby = area.buildings.find((b) => b.source === 'neighbours');
    expect(nearby?.height).toBe(18); // median of 12, 15, 18, 21, 24
    expect(area.buildings.find((b) => b.height === 3)?.source).toBe('type'); // the garage
    expect(
      area.buildings
        .filter((b) => b.source === 'type')
        .map((b) => b.height)
        .sort(),
    ).toEqual([3, 9]);
  });

  it('replaces an outline by its parts', () => {
    expect(area.stats.outlinesReplacedByParts).toBe(1);
    expect(area.buildings.some((b) => b.height === 40)).toBe(false);
    expect(area.buildings.some((b) => b.height === 60)).toBe(true);
  });

  it('splits ways at junctions, splits loops, and keeps only the connected network', () => {
    expect(area.stats.droppedComponents).toBe(1);
    // 3 streets x 2 + 3 footways x 2 + the loop as 2 edges.
    expect(area.edges).toHaveLength(14);
    for (const e of area.edges) {
      expect(e.from).not.toBe(e.to);
      expect(e.line.length).toBeGreaterThanOrEqual(4);
    }
    // The corner (60 N, 25 E) is south-west of the area's centre.
    expect(area.places[0]?.x).toBeLessThan(-200);
    expect(area.places[0]?.y).toBeLessThan(-200);
    expect(area.origin.lat).toBeCloseTo(60.0025, 7);
  });
});

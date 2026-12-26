/**
 * Reader for the OpenStreetMap PBF format (https://wiki.openstreetmap.org/wiki/PBF_Format).
 *
 * The file is a sequence of blobs, each a 4-byte big-endian header length, a
 * BlobHeader message and a Blob message whose payload is usually zlib data.
 * The decompressor is passed in so the same code runs in Node (zlib) and in
 * the browser (DecompressionStream).
 */
import { ProtoReader, readInt, readSVarint, readVarint, WIRE_BYTES } from './protobuf.ts';
import type { MemberType, OsmData, OsmNode, OsmRelation, OsmWay, Tags } from './types.ts';

export type Inflate = (data: Uint8Array, rawSize: number) => Promise<Uint8Array> | Uint8Array;

const MEMBER_TYPES: readonly MemberType[] = ['node', 'way', 'relation'];
const SUPPORTED_FEATURES = new Set(['OsmSchema-V0.6', 'DenseNodes', 'HistoricalInformation']);

interface BlockContext {
  readonly strings: string[];
  readonly granularity: number;
  readonly latOffset: number;
  readonly lonOffset: number;
}

function tagsFrom(
  keys: readonly number[],
  vals: readonly number[],
  strings: readonly string[],
): Tags | undefined {
  if (keys.length === 0) return undefined;
  const tags: Record<string, string> = {};
  for (let i = 0; i < keys.length; i++) {
    tags[strings[keys[i] as number] ?? ''] = strings[vals[i] as number] ?? '';
  }
  return tags;
}

/** Decode a whole PBF file. */
export async function readPbf(file: Uint8Array, inflate: Inflate): Promise<OsmData> {
  const nodes = new Map<number, OsmNode>();
  const ways: OsmWay[] = [];
  const relations: OsmRelation[] = [];
  let bounds: [number, number, number, number] | undefined;
  let timestamp: string | undefined;
  let writer: string | undefined;

  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let pos = 0;
  while (pos < file.length) {
    if (pos + 4 > file.length) throw new Error('Truncated PBF file');
    const headerLen = view.getUint32(pos);
    pos += 4;
    let type = '';
    let dataSize = 0;
    const header = new ProtoReader(file, pos, pos + headerLen);
    while (!header.done) {
      const [field, wire] = header.key();
      if (field === 1) type = header.string();
      else if (field === 3) dataSize = header.varint();
      else header.skip(wire);
    }
    pos += headerLen;
    const blob = await readBlob(file.subarray(pos, pos + dataSize), inflate);
    pos += dataSize;

    if (type === 'OSMHeader') {
      const h = readHeader(blob);
      bounds = h.bounds;
      timestamp = h.timestamp;
      writer = h.writer;
    } else if (type === 'OSMData') {
      readPrimitiveBlock(blob, nodes, ways, relations);
    }
  }
  return {
    nodes,
    ways,
    relations,
    ...(bounds ? { bounds } : {}),
    ...(timestamp ? { timestamp } : {}),
    ...(writer ? { writer } : {}),
  };
}

async function readBlob(data: Uint8Array, inflate: Inflate): Promise<Uint8Array> {
  const r = new ProtoReader(data);
  let raw: Uint8Array | undefined;
  let zlib: Uint8Array | undefined;
  let rawSize = 0;
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) raw = r.bytes();
    else if (field === 2) rawSize = r.varint();
    else if (field === 3) zlib = r.bytes();
    else if (field >= 4 && field <= 7 && wire === WIRE_BYTES) {
      throw new Error('This PBF file uses a compression other than zlib, which is not supported');
    } else r.skip(wire);
  }
  if (raw) return raw;
  if (zlib) return inflate(zlib, rawSize);
  return new Uint8Array();
}

function readHeader(buf: Uint8Array): {
  bounds?: [number, number, number, number];
  timestamp?: string;
  writer?: string;
} {
  const r = new ProtoReader(buf);
  const out: { bounds?: [number, number, number, number]; timestamp?: string; writer?: string } = {};
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) {
      const [s, e] = r.span();
      const b = new ProtoReader(buf, s, e);
      const v = [0, 0, 0, 0];
      while (!b.done) {
        const [f, w] = b.key();
        if (f >= 1 && f <= 4) v[f - 1] = b.svarint() * 1e-9;
        else b.skip(w);
      }
      // HeaderBBox fields: left, right, top, bottom.
      out.bounds = [v[0] as number, v[3] as number, v[1] as number, v[2] as number];
    } else if (field === 4) {
      const feature = r.string();
      if (!SUPPORTED_FEATURES.has(feature)) throw new Error(`Unsupported PBF feature: ${feature}`);
    } else if (field === 16) {
      out.writer = r.string();
    } else if (field === 32) {
      out.timestamp = new Date(r.int() * 1000).toISOString();
    } else r.skip(wire);
  }
  return out;
}

function readPrimitiveBlock(
  buf: Uint8Array,
  nodes: Map<number, OsmNode>,
  ways: OsmWay[],
  relations: OsmRelation[],
): void {
  const r = new ProtoReader(buf);
  const groups: [number, number][] = [];
  const strings: string[] = [];
  let granularity = 100;
  let latOffset = 0;
  let lonOffset = 0;
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) {
      const [s, e] = r.span();
      const st = new ProtoReader(buf, s, e);
      const decoder = new TextDecoder();
      while (!st.done) {
        const [f, w] = st.key();
        if (f === 1) strings.push(decoder.decode(st.bytes()));
        else st.skip(w);
      }
    } else if (field === 2) groups.push(r.span());
    else if (field === 17) granularity = r.varint();
    else if (field === 19) latOffset = r.int();
    else if (field === 20) lonOffset = r.int();
    else r.skip(wire);
  }
  const ctx: BlockContext = { strings, granularity, latOffset, lonOffset };
  for (const [s, e] of groups) readGroup(new ProtoReader(buf, s, e), ctx, nodes, ways, relations);
}

const coord = (ctx: BlockContext, offset: number, v: number): number => 1e-9 * (offset + ctx.granularity * v);

function readGroup(
  r: ProtoReader,
  ctx: BlockContext,
  nodes: Map<number, OsmNode>,
  ways: OsmWay[],
  relations: OsmRelation[],
): void {
  while (!r.done) {
    const [field, wire] = r.key();
    const [s, e] = field >= 1 && field <= 4 ? r.span() : [0, 0];
    if (field === 1) {
      const n = readNode(new ProtoReader(r.buf, s, e), ctx);
      nodes.set(n.id, n);
    } else if (field === 2) readDense(new ProtoReader(r.buf, s, e), ctx, nodes);
    else if (field === 3) ways.push(readWay(new ProtoReader(r.buf, s, e), ctx));
    else if (field === 4) relations.push(readRelation(new ProtoReader(r.buf, s, e), ctx));
    else r.skip(wire);
  }
}

function readNode(r: ProtoReader, ctx: BlockContext): OsmNode {
  let id = 0;
  let lat = 0;
  let lon = 0;
  const keys: number[] = [];
  const vals: number[] = [];
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) id = r.svarint();
    else if (field === 2) r.repeated(wire, readVarint, keys);
    else if (field === 3) r.repeated(wire, readVarint, vals);
    else if (field === 8) lat = r.svarint();
    else if (field === 9) lon = r.svarint();
    else r.skip(wire);
  }
  const tags = tagsFrom(keys, vals, ctx.strings);
  return {
    id,
    lat: coord(ctx, ctx.latOffset, lat),
    lon: coord(ctx, ctx.lonOffset, lon),
    ...(tags ? { tags } : {}),
  };
}

function readDense(r: ProtoReader, ctx: BlockContext, nodes: Map<number, OsmNode>): void {
  const ids: number[] = [];
  const lats: number[] = [];
  const lons: number[] = [];
  const kv: number[] = [];
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) r.repeated(wire, readSVarint, ids);
    else if (field === 8) r.repeated(wire, readSVarint, lats);
    else if (field === 9) r.repeated(wire, readSVarint, lons);
    else if (field === 10) r.repeated(wire, readInt, kv);
    else r.skip(wire);
  }
  let id = 0;
  let lat = 0;
  let lon = 0;
  let k = 0;
  for (let i = 0; i < ids.length; i++) {
    id += ids[i] as number;
    lat += lats[i] as number;
    lon += lons[i] as number;
    let tags: Record<string, string> | undefined;
    // keys_vals: key, value, key, value, ..., 0 for each node in turn (empty if no node has tags).
    if (kv.length > 0) {
      while (k < kv.length && kv[k] !== 0) {
        tags ??= {};
        tags[ctx.strings[kv[k] as number] ?? ''] = ctx.strings[kv[k + 1] as number] ?? '';
        k += 2;
      }
      k++;
    }
    nodes.set(id, {
      id,
      lat: coord(ctx, ctx.latOffset, lat),
      lon: coord(ctx, ctx.lonOffset, lon),
      ...(tags ? { tags } : {}),
    });
  }
}

function readWay(r: ProtoReader, ctx: BlockContext): OsmWay {
  let id = 0;
  const keys: number[] = [];
  const vals: number[] = [];
  const deltas: number[] = [];
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) id = r.int();
    else if (field === 2) r.repeated(wire, readVarint, keys);
    else if (field === 3) r.repeated(wire, readVarint, vals);
    else if (field === 8) r.repeated(wire, readSVarint, deltas);
    else r.skip(wire);
  }
  const refs: number[] = [];
  let ref = 0;
  for (const d of deltas) {
    ref += d;
    refs.push(ref);
  }
  return { id, refs, tags: tagsFrom(keys, vals, ctx.strings) ?? {} };
}

function readRelation(r: ProtoReader, ctx: BlockContext): OsmRelation {
  let id = 0;
  const keys: number[] = [];
  const vals: number[] = [];
  const roles: number[] = [];
  const memids: number[] = [];
  const types: number[] = [];
  while (!r.done) {
    const [field, wire] = r.key();
    if (field === 1) id = r.int();
    else if (field === 2) r.repeated(wire, readVarint, keys);
    else if (field === 3) r.repeated(wire, readVarint, vals);
    else if (field === 8) r.repeated(wire, readInt, roles);
    else if (field === 9) r.repeated(wire, readSVarint, memids);
    else if (field === 10) r.repeated(wire, readVarint, types);
    else r.skip(wire);
  }
  let ref = 0;
  const members = memids.map((d, i) => {
    ref += d;
    return {
      type: MEMBER_TYPES[types[i] ?? 0] ?? 'node',
      ref,
      role: ctx.strings[roles[i] ?? 0] ?? '',
    };
  });
  return { id, members, tags: tagsFrom(keys, vals, ctx.strings) ?? {} };
}

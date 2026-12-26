/**
 * Building heights from OpenStreetMap tags, following the Simple 3D Buildings
 * scheme (https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings), with a
 * documented estimate when nothing is tagged. See docs/HEIGHTS.md.
 */
import type { Tags } from './types.ts';

/** Height of one storey in metres, as used by the main 3D OSM renderers (OSM Buildings, F4, Streets GL). */
export const LEVEL_HEIGHT = 3;

/** Where a building's height came from, best first. */
export type HeightSource =
  /** A `height` tag: measured or surveyed by a mapper. */
  | 'height'
  /** Counted storeys (`building:levels`) times {@link LEVEL_HEIGHT}. */
  | 'levels'
  /** No tags: the median of tagged buildings nearby. */
  | 'neighbours'
  /** No tags and too few tagged neighbours: a default for the kind of building. */
  | 'type';

/** True for heights that come from the building's own tags. */
export const isTaggedSource = (s: HeightSource): boolean => s === 'height' || s === 'levels';

/**
 * Parse an OSM length value into metres. Accepts "12", "12.5", "12,5", "12 m",
 * "12m", "40 ft", "40'", "12'6\"", and the first value of a list ("12;14").
 * Returns undefined for anything else, including negative or absurd values.
 */
export function parseLength(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const s = raw.split(';')[0]?.trim().toLowerCase().replace(/^~\s*/, '') ?? '';
  let m: RegExpExecArray | null;
  let metres: number | undefined;
  if ((m = /^(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?)?$/.exec(s))) {
    metres = Number((m[1] as string).replace(',', '.'));
  } else if ((m = /^(\d+(?:\.\d+)?)\s*(ft|feet|')$/.exec(s))) {
    metres = Number(m[1]) * 0.3048;
  } else if ((m = /^(\d+)\s*'\s*(\d+(?:\.\d+)?)\s*(?:"|'')$/.exec(s))) {
    metres = Number(m[1]) * 0.3048 + Number(m[2]) * 0.0254;
  } else if ((m = /^(\d+(?:\.\d+)?)\s*cm$/.exec(s))) {
    metres = Number(m[1]) / 100;
  }
  if (metres === undefined || !Number.isFinite(metres) || metres < 0 || metres > 1000) return undefined;
  return metres;
}

/** Parse a storey count ("5", "5.5", "3;4"), returning undefined for nonsense. */
export function parseLevels(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const first = raw.split(';')[0]?.trim().replace(',', '.') ?? '';
  if (!/^\d+(\.\d+)?$/.test(first)) return undefined;
  const n = Number(first);
  return n >= 0 && n <= 200 ? n : undefined;
}

/** Broad kinds of building, for defaults and for which neighbours are comparable. */
export type BuildingKind = 'small' | 'house' | 'canopy' | 'tall-hall' | 'general';

const SMALL = new Set([
  'garage',
  'garages',
  'shed',
  'hut',
  'cabin',
  'kiosk',
  'toilets',
  'service',
  'transformer_tower',
  'container',
  'bunker',
  'guardhouse',
  'gatehouse',
  'booth',
]);
const HOUSE = new Set(['house', 'detached', 'semidetached_house', 'bungalow', 'terrace', 'farm', 'villa']);
const CANOPY = new Set(['roof', 'carport', 'shelter', 'canopy', 'pavilion']);
const TALL_HALL = new Set([
  'church',
  'cathedral',
  'mosque',
  'synagogue',
  'temple',
  'chapel',
  'stadium',
  'hangar',
]);

export function buildingKind(tags: Tags): BuildingKind {
  const b = tags.building ?? tags['building:part'] ?? 'yes';
  if (SMALL.has(b)) return 'small';
  if (HOUSE.has(b)) return 'house';
  if (CANOPY.has(b)) return 'canopy';
  if (TALL_HALL.has(b)) return 'tall-hall';
  return 'general';
}

/** Default total heights by kind, used only when there is no better estimate. */
export const DEFAULT_HEIGHT: Readonly<Record<BuildingKind, number>> = {
  small: 3,
  house: 6,
  // A canopy has no walls: modelled as a 1 m thick slab whose underside is at 3 m.
  canopy: 4,
  'tall-hall': 15,
  // Three storeys, the most common tagged value in most cities' mapped buildings.
  general: 9,
};

/** Underside height of a canopy whose tags give none. */
export const CANOPY_UNDERSIDE = 3;

export interface TaggedHeight {
  /** Top of the building, metres above ground, or undefined if untagged. */
  readonly height?: number;
  /** Underside (for overhangs, upper parts and canopies), metres above ground. */
  readonly minHeight: number;
  readonly source?: 'height' | 'levels';
}

/** Heights the tags themselves give. */
export function taggedHeight(tags: Tags): TaggedHeight {
  const kind = buildingKind(tags);
  const minTag = parseLength(tags.min_height);
  const minLevel = parseLevels(tags['building:min_level']);
  let minHeight = minTag ?? (minLevel !== undefined ? minLevel * LEVEL_HEIGHT : 0);

  const h = parseLength(tags.height);
  if (h !== undefined && h > 0) {
    if (kind === 'canopy' && minTag === undefined && minLevel === undefined) minHeight = Math.max(0, h - 1);
    return { height: h, minHeight: Math.min(minHeight, h), source: 'height' };
  }
  const levels = parseLevels(tags['building:levels']);
  if (levels !== undefined && levels > 0) {
    const roofHeight =
      parseLength(tags['roof:height']) ?? (parseLevels(tags['roof:levels']) ?? 0) * LEVEL_HEIGHT;
    const total = levels * LEVEL_HEIGHT + roofHeight;
    if (kind === 'canopy' && minTag === undefined && minLevel === undefined)
      minHeight = Math.max(0, total - 1);
    return { height: total, minHeight: Math.min(minHeight, total), source: 'levels' };
  }
  if (kind === 'canopy' && minTag === undefined && minLevel === undefined) minHeight = CANOPY_UNDERSIDE;
  return { minHeight };
}

/** True if a feature with these tags is a building (outline) or a building part. */
export function isBuildingLike(tags: Tags): 'building' | 'part' | undefined {
  if (tags.location === 'underground' || tags.building === 'no') return undefined;
  const layer = Number(tags.layer ?? 0);
  if (Number.isFinite(layer) && layer < 0) return undefined;
  if (tags['building:part'] !== undefined && tags['building:part'] !== 'no') return 'part';
  if (tags.building !== undefined) return 'building';
  return undefined;
}

/** Median of a list (which this function sorts in place). */
export function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const n = values.length;
  if (n === 0) return Number.NaN;
  const mid = n >> 1;
  return n % 2 === 1 ? (values[mid] as number) : ((values[mid - 1] as number) + (values[mid] as number)) / 2;
}

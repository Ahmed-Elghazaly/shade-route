/** A minimal, format-neutral OpenStreetMap data set. */

export type Tags = Readonly<Record<string, string>>;

export interface OsmNode {
  readonly id: number;
  readonly lat: number;
  readonly lon: number;
  readonly tags?: Tags;
}

export interface OsmWay {
  readonly id: number;
  readonly refs: readonly number[];
  readonly tags: Tags;
}

export type MemberType = 'node' | 'way' | 'relation';

export interface OsmMember {
  readonly type: MemberType;
  readonly ref: number;
  readonly role: string;
}

export interface OsmRelation {
  readonly id: number;
  readonly members: readonly OsmMember[];
  readonly tags: Tags;
}

export interface OsmData {
  readonly nodes: Map<number, OsmNode>;
  readonly ways: OsmWay[];
  readonly relations: OsmRelation[];
  /** Bounding box from the file header, if it had one: [minLon, minLat, maxLon, maxLat]. */
  readonly bounds?: readonly [number, number, number, number];
  /** Data timestamp from the file header (ISO 8601), if it had one. */
  readonly timestamp?: string;
  /** What wrote the file, if it said. */
  readonly writer?: string;
}

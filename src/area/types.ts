/**
 * The compact, ready-to-use form of one area: everything the app needs, in
 * metres on the area's local tangent plane (see src/geo/enu.ts).
 */
import type { HeightSource } from '../osm/heights.ts';

export interface AreaBuilding {
  /** OpenStreetMap object, such as "w4253124" (way) or "r123" (relation). */
  readonly osm: string;
  /** Outer ring then holes, each [x0, y0, x1, y1, ...] in metres. */
  readonly rings: number[][];
  /** Top above ground, metres. */
  readonly height: number;
  /** Underside above ground, metres (0 for an ordinary building). */
  readonly minHeight: number;
  readonly source: HeightSource;
  readonly name?: string;
}

export type EdgeKind = 'footway' | 'pedestrian' | 'steps' | 'path' | 'street' | 'main-road' | 'service';

export interface AreaEdge {
  /** Indices into {@link AreaData.nodes}. */
  readonly from: number;
  readonly to: number;
  /** Polyline from `from` to `to`, [x0, y0, ...], endpoints included. */
  readonly line: number[];
  readonly kind: EdgeKind;
  /** Under a roof, in a tunnel or arcade: shaded at any hour. */
  readonly covered?: boolean;
  readonly name?: string;
  readonly osm: string;
}

export interface AreaPlace {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface AreaData {
  readonly format: 1;
  readonly id: string;
  readonly name: string;
  /** IANA time zone, for turning the clock time people choose into an instant. */
  readonly timeZone: string;
  readonly origin: { readonly lat: number; readonly lon: number };
  /** Ground elevation above sea level, metres (used for the sun's parallax). */
  readonly elevation: number;
  /** [minX, minY, maxX, maxY], metres. */
  readonly bounds: [number, number, number, number];
  readonly dataDate: string;
  readonly dataSource: string;
  readonly buildings: AreaBuilding[];
  /** Junctions and dead ends of the walking network, [x0, y0, x1, y1, ...]. */
  readonly nodes: number[];
  readonly edges: AreaEdge[];
  readonly parks: number[][][];
  readonly water: number[][][];
  /** Coastline and riverbank lines, for drawing only. */
  readonly coast: number[][];
  /** Suggested start and end points. */
  readonly places: AreaPlace[];
  readonly stats: AreaStats;
}

export interface AreaStats {
  readonly buildings: number;
  readonly bySource: Readonly<Record<HeightSource, number>>;
  /** Footprint area by height source, square metres. */
  readonly areaBySource: Readonly<Record<HeightSource, number>>;
  readonly parts: number;
  readonly outlinesReplacedByParts: number;
  readonly walkEdges: number;
  readonly walkLengthM: number;
  readonly droppedComponents: number;
}

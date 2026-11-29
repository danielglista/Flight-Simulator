import type { ScaleConfig } from '../../config/scales';
import { createGrid, type GridPatch, type Region } from './grid';
import type { Polygon } from './polygon';

/** An airport as the generator placed it: where it is and which ground it leveled. */
export interface MapAirport {
  readonly id: string;
  /** Center, world meters. */
  readonly x: number;
  readonly y: number;
  /** Field height, real meters. */
  readonly elevationM: number;
  /** Real meters per world meter of `ground`. */
  readonly scale: number;
  /** Leveled, dry polygons, local real meters from the center. */
  readonly ground: readonly Polygon[];
}

/** One piece of highway: all over land, or all a bridge. */
export interface MapRoad {
  readonly kind: 'major' | 'minor';
  readonly bridge: boolean;
  /** x, y, x, y ... world meters. */
  readonly points: readonly number[];
}

/** One building: a rectangle standing on the ground at its center. */
export interface MapBuilding {
  /** Center, world m. */
  readonly x: number;
  readonly y: number;
  /** Along the street heading, and across it, world m. */
  readonly width: number;
  readonly depth: number;
  /** Degrees clockwise from north. */
  readonly angle: number;
  /** Roof above the ground, world m. */
  readonly height: number;
  /** Index of its district type (0 downtown, 1 residential, 2 suburb, 3 industrial). */
  readonly style: number;
}

/**
 * One piece of a landmark (E6): a rectangle, north-aligned or turned, that may narrow toward its top, so a shaft, a pyramid or a
 * hipped roof is one solid; or a circle, standing straight or tapered (`drum`) or rounded over (`dome`), where `width`
 * and `depth` are its diameter; or a flat-topped `prism` on any convex outline, for walls that do not run north to south. World m; `bottom` and `top` are above the ground at the landmark's center.
 */
export interface LandmarkSolid {
  readonly x: number;
  readonly y: number;
  /** East to west, and north to south, at the bottom and at the top. */
  readonly width: number;
  readonly depth: number;
  readonly topWidth: number;
  readonly topDepth: number;
  readonly bottom: number;
  readonly top: number;
  /** Names a color in config/palette.ts. */
  readonly material: string;
  /** Absent for a rectangle. */
  readonly shape?: 'drum' | 'dome' | 'prism';
  /** A rectangle's turn, degrees clockwise: `width` then runs that far round from east. */
  readonly turn?: number;
  /** Part of the ground itself, such as a hill: drawn under the rest, whose shadows then fall on it. */
  readonly base?: boolean;
  /** A prism's plan: x, y of each corner of a convex outline, counterclockwise. Its x, y, width and depth are then the box round it. */
  readonly points?: readonly number[];
  /** The color of the top from above, where it differs from the walls. */
  readonly cap?: string;
  /** Spacing of the columns or windows drawn up its walls, world m. Absent for a plain wall. */
  readonly columns?: number;
}

/** Flat ground decoration around a landmark: drawn from above only. World m. `detail` pieces show only close in. */
export type LandmarkDecor = { readonly detail?: boolean } & (
  | { readonly kind: 'polygon'; readonly material: string; readonly points: readonly number[] }
  | { readonly kind: 'rect'; readonly material: string; readonly x: number; readonly y: number; readonly width: number; readonly depth: number; readonly turn?: number }
  | { readonly kind: 'disc'; readonly material: string; readonly x: number; readonly y: number; readonly radius: number }
  | { readonly kind: 'ring'; readonly material: string; readonly x: number; readonly y: number; readonly radius: number; readonly width: number }
  | { readonly kind: 'line'; readonly material: string; readonly width: number; readonly points: readonly number[] }
);

/** A thin line in the air, such as a cable or a brace: drawn, not solid. World m; z above the landmark's ground. */
export interface LandmarkWire {
  readonly material: string;
  /** x, y, z, x, y, z ... */
  readonly points: readonly number[];
}

export interface MapLandmark {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly solids: readonly LandmarkSolid[];
  readonly decor: readonly LandmarkDecor[];
  readonly wires?: readonly LandmarkWire[];
  /** A circle of flag poles: drawn, not solid. */
  readonly posts?: { readonly x: number; readonly y: number; readonly radius: number; readonly count: number; readonly height: number };
}

/** Where a fine patch lies, world m, and how big it is. */
export interface PatchInfo {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellM: number;
}

/** The index of a map held by region (S2): what is always in memory. */
export interface MapIndex {
  /** The base grid, whose southwest corner is world (0, 0). */
  readonly cols: number;
  readonly rows: number;
  readonly cellM: number;
  readonly scales: ScaleConfig;
  /** Real meters of building height per world meter. */
  readonly buildingHeightScale: number;
  readonly airports: readonly MapAirport[];
  readonly patches: readonly PatchInfo[];
  /** [column, row] of every region, row 0 south. */
  readonly regions: readonly (readonly [number, number])[];
}

export const INDEX_FILE = 'index.json';
export const regionFile = (cx: number, cy: number): string => `r_${cx}_${cy}.bin`;
export const patchFile = (id: string): string => `p_${id}.bin`;

export const INDEX_FORMAT = 'FSMAP3';
export const REGION_MAGIC = 'FSREG1';
/** Magic, then the length of the JSON head (u32 LE). */
export const REGION_HEAD_BYTES = 10;
/** x, y, width, depth, angle, height, style: float64 LE each. */
export const BUILDING_FIELDS = 7;

/** What a region file's JSON head holds. */
export interface RegionHead {
  readonly cx: number;
  readonly cy: number;
  /** The first cell stored, and how many: its own cells and one more all round. */
  readonly col0: number;
  readonly row0: number;
  readonly cols: number;
  readonly rows: number;
  readonly roads: readonly MapRoad[];
  readonly landmarks: readonly MapLandmark[];
  /** How many follow the cells. */
  readonly buildings: number;
}

export function parseIndex(json: unknown): MapIndex {
  const index = json as (MapIndex & { readonly format?: string }) | null;
  if (index?.format !== INDEX_FORMAT) throw new Error('Not a map index; rebuild with tools/build-map.mjs');
  return index;
}

/** Fills the arrays from elevation (int16 LE), terrain (u8) and water (u8) starting at byte `at`. */
function readCells(buffer: ArrayBuffer, at: number, elevation: Int16Array, terrain: Uint8Array, water: Uint8Array): void {
  const cells = elevation.length;
  const view = new DataView(buffer, at, cells * 2);
  for (let i = 0; i < cells; i++) elevation[i] = view.getInt16(i * 2, true);
  terrain.set(new Uint8Array(buffer, at + cells * 2, cells));
  water.set(new Uint8Array(buffer, at + cells * 3, cells));
}

/** Reads a region file written by `tools/map/split.ts`: magic, head length, JSON head, the cells, then the buildings. */
export function parseRegion(buffer: ArrayBuffer): Region {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < REGION_HEAD_BYTES || String.fromCharCode(...bytes.subarray(0, REGION_MAGIC.length)) !== REGION_MAGIC) throw new Error('Not a region file (expected FSREG1)');
  const headLength = new DataView(buffer).getUint32(REGION_MAGIC.length, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(REGION_HEAD_BYTES, REGION_HEAD_BYTES + headLength))) as RegionHead;
  const cells = head.cols * head.rows;
  const at = REGION_HEAD_BYTES + headLength;
  if (at + cells * 4 + head.buildings * BUILDING_FIELDS * 8 !== bytes.length) throw new Error('Region file is cut short');
  const tile = { col0: head.col0, row0: head.row0, cols: head.cols, rows: head.rows, elevation: new Int16Array(cells), terrain: new Uint8Array(cells), water: new Uint8Array(cells) };
  readCells(buffer, at, tile.elevation, tile.terrain, tile.water);
  const view = new DataView(buffer, at + cells * 4);
  const buildings = Array.from({ length: head.buildings }, (_, i): MapBuilding => {
    const f = (k: number): number => view.getFloat64((i * BUILDING_FIELDS + k) * 8, true);
    return { x: f(0), y: f(1), width: f(2), depth: f(3), angle: f(4), height: f(5), style: f(6) };
  });
  return { id: `${head.cx},${head.cy}`, cx: head.cx, cy: head.cy, tile, buildings, roads: head.roads, landmarks: head.landmarks };
}

/** Reads a patch file: its cells and nothing else, sized as the index says. */
export function parsePatch(buffer: ArrayBuffer, info: PatchInfo): GridPatch {
  const cells = info.cols * info.rows;
  if (buffer.byteLength !== cells * 4) throw new Error(`Patch file ${info.id} is not ${cells * 4} bytes`);
  const grid = createGrid(info.cols, info.rows, info.cellM);
  readCells(buffer, 0, grid.elevation, grid.terrain, grid.water);
  return { id: info.id, x: info.x, y: info.y, grid };
}

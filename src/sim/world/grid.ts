import { PATCH_BLEND_M } from '../../config/map';
import type { ScaleConfig } from '../../config/scales';
import { airportContains, blendWeight, fineSurfaceAt, OFF_AIRPORT, onRunway, type Airport, type Runway } from './airport';
import type { MapBuilding, MapLandmark, MapRoad } from './mapFile';
import { Terrain } from './terrain';

/** Cells per chunk side. Chunks are a drawing and loading unit only. */
export const CHUNK_CELLS = 256;

/**
 * Index is `row * cols + col`. Column 0 is west and row 0 is SOUTH, so row
 * increases with world y. World (0, 0) is the southwest corner of cell (0, 0).
 */
export interface WorldGrid {
  readonly cols: number;
  readonly rows: number;
  /** World meters per cell side. */
  readonly cellSize: number;
  /** The SOLID ground, REAL meters above sea level; negative is below it (sea floor, lake bed). */
  readonly elevation: Int16Array;
  /** What the ground is made of (even under water). */
  readonly terrain: Uint8Array;
  /**
   * Depth of inland water (lakes, rivers) over the ground, REAL meters; 0 is none.
   * The water surface is then elevation + depth. Open sea is implied instead:
   * any cell whose ground is below sea level is wet, with its surface at 0.
   */
  readonly water: Uint8Array;
  /** Airports laid over the base grid (fine surface, exact runways, flat ground). Usually few. */
  readonly airports: readonly Airport[];
  /** Finer grids laid over parts of this one (airports, city cores). Lookups use a patch where one covers the point. */
  readonly patches?: readonly GridPatch[];
  /** Highways drawn over the ground (E5). No height and no effect on flight. */
  readonly roads?: readonly MapRoad[];
  /** City buildings (E5). Not part of `heightAt`. */
  readonly buildings?: readonly MapBuilding[];
  /** Authored landmarks (E6). Not part of `heightAt`. */
  readonly landmarks?: readonly MapLandmark[];
  /**
   * Set on a map held by region (S2): the cells and what stands on them then come from the loaded regions, and the
   * arrays and lists above are empty. Where nothing is loaded the map reads as flat, dry seabed at sea level.
   */
  readonly store?: RegionStore;
}

/** The cells [col0, col0 + cols) x [row0, row0 + rows) of a map, stored as a grid's are. */
export interface Tile {
  readonly col0: number;
  readonly row0: number;
  readonly cols: number;
  readonly rows: number;
  readonly elevation: Int16Array;
  readonly terrain: Uint8Array;
  readonly water: Uint8Array;
}

/** What stands on part of the map; filed and dropped together. A grid not held by region is one part. */
export interface WorldPart {
  /** Names a region; the same each time it is loaded. */
  readonly id?: string;
  readonly buildings?: readonly MapBuilding[];
  readonly roads?: readonly MapRoad[];
  readonly landmarks?: readonly MapLandmark[];
}

/** One square of CHUNK_CELLS cells a side. */
export interface Region extends WorldPart {
  readonly id: string;
  readonly cx: number;
  readonly cy: number;
  /** Its own cells and one more all round, so a lookup near a border needs no neighbor. */
  readonly tile: Tile;
}

export interface RegionStore {
  /** Regions across and up the map. */
  readonly nx: number;
  readonly ny: number;
  /** Loaded region (cx, cy) at `cy * nx + cx`. */
  readonly at: readonly (Region | undefined)[];
  /** The loaded ones: a new array after every change. */
  readonly parts: readonly Region[];
}

const unsplit = new WeakMap<WorldGrid, readonly WorldPart[]>();

/** What is loaded: the same array until that changes. */
export function partsOf(grid: WorldGrid): readonly WorldPart[] {
  if (grid.store) return grid.store.parts;
  let parts = unsplit.get(grid);
  if (!parts) unsplit.set(grid, (parts = [grid]));
  return parts;
}

/** Something worked out once for each part, when first asked, and forgotten with it. */
export function perPart<T>(make: (part: WorldPart) => T): (part: WorldPart) => T {
  const made = new WeakMap<WorldPart, { readonly value: T }>();
  return (part) => {
    let m = made.get(part);
    if (!m) made.set(part, (m = { value: make(part) }));
    return m.value;
  };
}

/** A finer grid whose southwest corner sits at (x, y) world meters. Its own airports and patches are not used. */
export interface GridPatch {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly grid: WorldGrid;
}

/** A north-aligned box on the ground, world m. */
export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Things filed by the squares of ground they cover, so a lookup costs what is near and not what is on the whole map. */
export interface Buckets<T> {
  /** Those filed in the square holding (x, y), in the order given: every one whose box holds the point, and maybe others. */
  at(x: number, y: number): readonly T[];
  /**
   * Those filed in any square a turned rectangle crosses, each once, in the order given. The rectangle runs from `from`
   * to `to` along `heading` (radians clockwise from north) from `origin`, and from `lo` to `hi` to the LEFT of that line.
   */
  within(origin: { readonly x: number; readonly y: number }, heading: number, from: number, to: number, lo: number, hi: number): T[];
}

/** Files each item under every `size` m square its box touches. */
export function bucketsOf<T>(items: readonly T[], size: number, box: (item: T) => Box): Buckets<T> {
  // One number per square: columns and rows stay far inside half a million.
  const key = (i: number, j: number): number => i * 1e6 + j;
  const cell = (v: number): number => Math.floor(v / size);
  const squares = new Map<number, { readonly items: T[]; readonly order: number[] }>();
  items.forEach((item, n) => {
    const b = box(item);
    for (let i = cell(b.minX); i <= cell(b.maxX); i++) {
      for (let j = cell(b.minY); j <= cell(b.maxY); j++) {
        let square = squares.get(key(i, j));
        if (!square) squares.set(key(i, j), (square = { items: [], order: [] }));
        square.items.push(item);
        square.order.push(n);
      }
    }
  });
  const none: readonly T[] = [];
  return {
    at: (x, y) => squares.get(key(cell(x), cell(y)))?.items ?? none,
    within(origin, heading, from, to, lo, hi) {
      const dx = Math.sin(heading);
      const dy = Math.cos(heading);
      const corner = (along: number, left: number) => ({ x: origin.x + dx * along - dy * left, y: origin.y + dy * along + dx * left });
      const quad = [corner(from, lo), corner(to, lo), corner(to, hi), corner(from, hi)];
      const xs = quad.map((p) => p.x);
      const found: number[] = [];
      // Column of squares by column: the rows are those between the rectangle's edges where they pass through it.
      for (let i = cell(Math.min(...xs)); i <= cell(Math.max(...xs)); i++) {
        let south = Infinity;
        let north = -Infinity;
        for (let e = 0; e < 4; e++) {
          const a = quad[e] as { x: number; y: number };
          const b = quad[(e + 1) % 4] as { x: number; y: number };
          const west = Math.max(Math.min(a.x, b.x), i * size);
          const east = Math.min(Math.max(a.x, b.x), (i + 1) * size);
          if (west > east) continue;
          const upright = a.x === b.x;
          const y0 = upright ? a.y : a.y + ((b.y - a.y) * (west - a.x)) / (b.x - a.x);
          const y1 = upright ? b.y : a.y + ((b.y - a.y) * (east - a.x)) / (b.x - a.x);
          south = Math.min(south, y0, y1);
          north = Math.max(north, y0, y1);
        }
        for (let j = cell(south); j <= cell(north); j++) {
          for (const n of squares.get(key(i, j))?.order ?? []) found.push(n);
        }
      }
      // An item covering several squares was found several times.
      const sorted = Int32Array.from(found).sort();
      const out: T[] = [];
      for (let k = 0; k < sorted.length; k++) if (k === 0 || sorted[k] !== sorted[k - 1]) out.push(items[sorted[k] as number] as T);
      return out;
    },
  };
}

/** Airport and patch lists per terrain chunk, built the first time a list is asked about. */
const chunked = new WeakMap<readonly unknown[], Buckets<unknown>>();

/** A list this short is quicker to walk than to look up (measured on the built map, which has 3 airports and 5 patches). */
const WALK_UP_TO = 8;

/** Those of `list` that may cover (x, y), in the list's order. */
function inChunk<T>(grid: WorldGrid, list: readonly T[], x: number, y: number, box: (item: T) => Box): readonly T[] {
  if (list.length <= WALK_UP_TO) return list;
  let buckets = chunked.get(list) as Buckets<T> | undefined;
  if (!buckets) chunked.set(list, (buckets = bucketsOf(list, CHUNK_CELLS * grid.cellSize, box)));
  return buckets.at(x, y);
}

const patchBox = (p: GridPatch): Box => ({ minX: p.x, minY: p.y, maxX: p.x + p.grid.cols * p.grid.cellSize, maxY: p.y + p.grid.rows * p.grid.cellSize });

/** The first patch covering (x, y), or null. */
export function patchAt(grid: WorldGrid, x: number, y: number): GridPatch | null {
  if (!grid.patches) return null;
  for (const p of inChunk(grid, grid.patches, x, y, patchBox)) {
    if (x >= p.x && y >= p.y && x < p.x + p.grid.cols * p.grid.cellSize && y < p.y + p.grid.rows * p.grid.cellSize) return p;
  }
  return null;
}

export function createGrid(cols: number, rows: number, cellSize: number): WorldGrid {
  return {
    cols,
    rows,
    cellSize,
    elevation: new Int16Array(cols * rows),
    terrain: new Uint8Array(cols * rows),
    water: new Uint8Array(cols * rows),
    airports: [],
  };
}

/** The airport whose ground contains (x, y), or null: its boundary, or for a masked airport its ground cells. */
export function airportAt(grid: WorldGrid, x: number, y: number): Airport | null {
  // An airport's own bounds are its box.
  for (const a of inChunk(grid, grid.airports, x, y, (a) => a)) {
    if (airportContains(a, x, y) && !(a.masked && fineSurfaceAt(a, x, y) === OFF_AIRPORT)) return a;
  }
  return null;
}

/** The airport and runway under (x, y), or null. */
export function runwayAt(
  grid: WorldGrid,
  x: number,
  y: number,
): { readonly airport: Airport; readonly runway: Runway } | null {
  const airport = airportAt(grid, x, y);
  if (!airport) return null;
  for (const runway of airport.runways) if (onRunway(runway, x, y)) return { airport, runway };
  return null;
}

/** The loaded cells holding (col, row): its region's, or else the margin of a neighbor's. */
function tileAt(grid: WorldGrid, store: RegionStore, col: number, row: number): Tile | undefined {
  const own = store.at[Math.floor(row / CHUNK_CELLS) * store.nx + Math.floor(col / CHUNK_CELLS)];
  if (own) return own.tile;
  for (let r = Math.max(0, row - 1); r <= Math.min(grid.rows - 1, row + 1); r++) {
    for (let c = Math.max(0, col - 1); c <= Math.min(grid.cols - 1, col + 1); c++) {
      const near = store.at[Math.floor(r / CHUNK_CELLS) * store.nx + Math.floor(c / CHUNK_CELLS)];
      if (near) return near.tile;
    }
  }
  return undefined;
}

// One reader per stored array: a shared one taking the array's name is several times slower.

/** Elevation of a cell on the map; 0 where nothing is loaded. */
function storedElevation(grid: WorldGrid, col: number, row: number): number {
  if (!grid.store) return grid.elevation[row * grid.cols + col] ?? 0;
  const t = tileAt(grid, grid.store, col, row);
  return t === undefined ? 0 : (t.elevation[(row - t.row0) * t.cols + col - t.col0] ?? 0);
}

/** Terrain code of a BASE cell on the map. Ignores airports and patches. */
export function terrainAtCell(grid: WorldGrid, col: number, row: number): number {
  if (!grid.store) return grid.terrain[row * grid.cols + col] ?? 0;
  const t = tileAt(grid, grid.store, col, row);
  return t === undefined ? 0 : (t.terrain[(row - t.row0) * t.cols + col - t.col0] ?? 0);
}

export function cellIndex(grid: WorldGrid, col: number, row: number): number {
  return row * grid.cols + col;
}

export function worldWidth(grid: WorldGrid): number {
  return grid.cols * grid.cellSize;
}

export function worldHeight(grid: WorldGrid): number {
  return grid.rows * grid.cellSize;
}

/** Elevation (real m) of a BASE cell, with indices clamped to the map. Ignores airports. */
export function elevationAtCell(grid: WorldGrid, col: number, row: number): number {
  const c = Math.min(grid.cols - 1, Math.max(0, col));
  const r = Math.min(grid.rows - 1, Math.max(0, row));
  return storedElevation(grid, c, r);
}

/**
 * Terrain code at (x, y), world meters. Inside an airport: the runway if on
 * one, else its fine grid; otherwise the base cell. Outside the map: seabed.
 */
export function surfaceAt(grid: WorldGrid, x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Terrain.seabed;
  const col = Math.floor(x / grid.cellSize);
  const row = Math.floor(y / grid.cellSize);
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return Terrain.seabed;
  const airport = airportAt(grid, x, y);
  if (airport) {
    for (const rw of airport.runways) if (onRunway(rw, x, y)) return Terrain.runway;
    return fineSurfaceAt(airport, x, y);
  }
  const patch = patchAt(grid, x, y);
  if (patch) {
    const c = Math.floor((x - patch.x) / patch.grid.cellSize);
    const r = Math.floor((y - patch.y) / patch.grid.cellSize);
    return patch.grid.terrain[r * patch.grid.cols + c] ?? Terrain.seabed;
  }
  return terrainAtCell(grid, col, row);
}

/** Water surface of a BASE cell in REAL meters above sea level, or NaN where it is dry. Indices are clamped. Ignores airports. */
export function waterLevelAtCell(grid: WorldGrid, col: number, row: number): number {
  const c = Math.min(grid.cols - 1, Math.max(0, col));
  const r = Math.min(grid.rows - 1, Math.max(0, row));
  // Both from one search for the cell: the side view asks this for every column.
  let i = r * grid.cols + c;
  let cells: Pick<Tile, 'elevation' | 'water'> | undefined = grid;
  if (grid.store) {
    const t = tileAt(grid, grid.store, c, r);
    if (t) i = (r - t.row0) * t.cols + c - t.col0;
    cells = t;
  }
  const e = cells?.elevation[i] ?? 0;
  const d = cells?.water[i] ?? 0;
  if (d > 0) return e + d;
  return e < 0 ? 0 : NaN;
}

/** Between the four cells of a tile round (fx, fy), which are map cells; the tile holds all four. */
function between({ elevation, cols, col0, row0 }: Tile, fx: number, fy: number): number {
  const c = Math.floor(fx);
  const r = Math.floor(fy);
  // Taken from the map's cell numbers, as below, so both give the same to the last bit.
  const tx = fx - c;
  const ty = fy - r;
  const i = (r - row0) * cols + c - col0;
  const south = (elevation[i] as number) * (1 - tx) + (elevation[i + 1] as number) * tx;
  const north = (elevation[i + cols] as number) * (1 - tx) + (elevation[i + cols + 1] as number) * tx;
  return south * (1 - ty) + north * ty;
}

/** Bilinear elevation between cell centers, REAL meters, at grid-local (x, y). */
function bilinear(grid: WorldGrid, x: number, y: number): number {
  if (grid.store) {
    // The region under the point holds all four cells, in its own square or the margin round it: found once.
    const col = Math.min(grid.cols - 1, Math.max(0, Math.floor(x / grid.cellSize)));
    const row = Math.min(grid.rows - 1, Math.max(0, Math.floor(y / grid.cellSize)));
    const own = grid.store.at[Math.floor(row / CHUNK_CELLS) * grid.store.nx + Math.floor(col / CHUNK_CELLS)];
    if (own) return between(own.tile, x / grid.cellSize - 0.5, y / grid.cellSize - 0.5);
  }
  const fx = x / grid.cellSize - 0.5;
  const fy = y / grid.cellSize - 0.5;
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const tx = fx - c0;
  const ty = fy - r0;
  const south = elevationAtCell(grid, c0, r0) * (1 - tx) + elevationAtCell(grid, c0 + 1, r0) * tx;
  const north =
    elevationAtCell(grid, c0, r0 + 1) * (1 - tx) + elevationAtCell(grid, c0 + 1, r0 + 1) * tx;
  return south * (1 - ty) + north * ty;
}

/** Map elevation (REAL m), airports ignored: a patch where there is one, blended to the base near its edge. */
function mapElevation(grid: WorldGrid, x: number, y: number): number {
  const patch = patchAt(grid, x, y);
  if (!patch) return bilinear(grid, x, y);
  const lx = x - patch.x;
  const ly = y - patch.y;
  const fine = bilinear(patch.grid, lx, ly);
  const edge = Math.min(lx, ly, patch.grid.cols * patch.grid.cellSize - lx, patch.grid.rows * patch.grid.cellSize - ly);
  if (edge >= PATCH_BLEND_M) return fine;
  const t = edge / PATCH_BLEND_M;
  const coarse = bilinear(grid, x, y);
  return coarse + (fine - coarse) * (t * t * (3 - 2 * t));
}

/**
 * Ground (solid bed) height in WORLD meters at (x, y): bilinear between cell
 * centers, the stored real elevation divided by the altitude scale. Outside the map: 0.
 */
export function groundAt(grid: WorldGrid, scale: ScaleConfig, x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
  if (x < 0 || y < 0 || x > worldWidth(grid) || y > worldHeight(grid)) return 0;
  const airport = airportAt(grid, x, y);
  if (!airport) return mapElevation(grid, x, y) / scale.altitude;
  // Flat at the field elevation inside the blend band, the base ground at the boundary. The flat part does not read
  // the map, so an airport's heights are right whether or not its region is loaded.
  const field = airport.fieldElevationM / scale.altitude;
  const weight = blendWeight(airport, x, y);
  if (weight >= 1) return field;
  const base = mapElevation(grid, x, y) / scale.altitude;
  return base + (field - base) * weight;
}

/**
 * Water surface height in WORLD meters at (x, y), or NaN where it is dry. Water
 * is flat per cell (nearest cell), so a river on a slope does not tilt. Outside
 * the map it is open sea at 0.
 */
export function waterLevelAt(grid: WorldGrid, scale: ScaleConfig, x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN;
  if (x < 0 || y < 0 || x > worldWidth(grid) || y > worldHeight(grid)) return 0;
  if (airportAt(grid, x, y)) return NaN; // validated dry (a masked airport only where its ground is)
  const patch = patchAt(grid, x, y);
  const layer = patch ? patch.grid : grid;
  const level = waterLevelAtCell(layer, Math.floor((x - (patch?.x ?? 0)) / layer.cellSize), Math.floor((y - (patch?.y ?? 0)) / layer.cellSize));
  return level / scale.altitude;
}

/**
 * Height of whatever is on top, in WORLD meters: the water surface where it is
 * wet (never below the bed), else the ground. This is what flight sees.
 * Outside the map: 0.
 */
export function heightAt(grid: WorldGrid, scale: ScaleConfig, x: number, y: number): number {
  const g = groundAt(grid, scale, x, y);
  const w = waterLevelAt(grid, scale, x, y);
  return Number.isNaN(w) ? g : Math.max(g, w);
}

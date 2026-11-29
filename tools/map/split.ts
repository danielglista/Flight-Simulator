/** Cuts a built map into the index and the region and patch files the game loads (S2). Read back by `sim/world/mapFile.ts`. */
import { CHUNK_CELLS, type GridPatch, type WorldGrid } from '../../src/sim/world/grid';
import {
  BUILDING_FIELDS,
  INDEX_FILE,
  INDEX_FORMAT,
  patchFile,
  REGION_HEAD_BYTES,
  REGION_MAGIC,
  regionFile,
  type MapIndex,
  type MapLandmark,
  type MapRoad,
  type RegionHead,
} from '../../src/sim/world/mapFile';
import { tileRoads } from '../../src/views/roadLayer';

export interface SplitInput {
  readonly index: Pick<MapIndex, 'scales' | 'buildingHeightScale' | 'airports'>;
  /** The whole base grid, with its patches, buildings, roads and landmarks. */
  readonly grid: WorldGrid;
}

/** Elevation (int16 LE), terrain (u8), water (u8) of `cells` cells, the i-th taken from cell `source(i)`. */
function writeCells(out: Uint8Array, at: number, cells: number, grid: WorldGrid, source: (i: number) => number): void {
  const view = new DataView(out.buffer, out.byteOffset + at, cells * 2);
  for (let i = 0; i < cells; i++) {
    const from = source(i);
    view.setInt16(i * 2, grid.elevation[from] as number, true);
    out[at + cells * 2 + i] = grid.terrain[from] as number;
    out[at + cells * 3 + i] = grid.water[from] as number;
  }
}

function patchBytes(p: GridPatch): Uint8Array {
  const cells = p.grid.cols * p.grid.rows;
  const out = new Uint8Array(cells * 4);
  writeCells(out, 0, cells, p.grid, (i) => i);
  return out;
}

/** File name to contents. Each building and landmark goes with the region holding its center; roads are cut at borders. */
export function splitMap({ index, grid }: SplitInput): Map<string, Uint8Array> {
  const size = CHUNK_CELLS * grid.cellSize;
  const nx = Math.ceil(grid.cols / CHUNK_CELLS);
  const ny = Math.ceil(grid.rows / CHUNK_CELLS);
  const clamp = (v: number, n: number): number => Math.min(n - 1, Math.max(0, v));
  const regionOf = (x: number, y: number): number => clamp(Math.floor(y / size), ny) * nx + clamp(Math.floor(x / size), nx);

  const lists = <T>(): T[][] => Array.from({ length: nx * ny }, () => []);
  const buildings = lists<number[]>();
  for (const b of grid.buildings ?? []) buildings[regionOf(b.x, b.y)]?.push([b.x, b.y, b.width, b.depth, b.angle, b.height, b.style]);
  const landmarks = lists<MapLandmark>();
  for (const l of grid.landmarks ?? []) landmarks[regionOf(l.x, l.y)]?.push(l);
  const roads = lists<MapRoad>();
  for (const [key, pieces] of tileRoads(grid.roads ?? [], size)) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    roads[clamp(j, ny) * nx + clamp(i, nx)]?.push(...pieces);
  }

  const files = new Map<string, Uint8Array>();
  const regions: [number, number][] = [];
  for (let cy = 0; cy < ny; cy++) {
    for (let cx = 0; cx < nx; cx++) {
      const id = cy * nx + cx;
      const col0 = cx * CHUNK_CELLS - 1;
      const row0 = cy * CHUNK_CELLS - 1;
      const cols = Math.min(CHUNK_CELLS, grid.cols - cx * CHUNK_CELLS) + 2;
      const rows = Math.min(CHUNK_CELLS, grid.rows - cy * CHUNK_CELLS) + 2;
      const own = buildings[id] ?? [];
      const head: RegionHead = { cx, cy, col0, row0, cols, rows, roads: roads[id] ?? [], landmarks: landmarks[id] ?? [], buildings: own.length };
      const json = new TextEncoder().encode(JSON.stringify(head));
      const cells = cols * rows;
      const at = REGION_HEAD_BYTES + json.length;
      const out = new Uint8Array(at + cells * 4 + own.length * BUILDING_FIELDS * 8);
      out.set(new TextEncoder().encode(REGION_MAGIC));
      new DataView(out.buffer).setUint32(REGION_MAGIC.length, json.length, true);
      out.set(json, REGION_HEAD_BYTES);
      // The margin past the map's edge repeats the edge, as a lookup there is clamped to it.
      writeCells(out, at, cells, grid, (i) => clamp(row0 + Math.floor(i / cols), grid.rows) * grid.cols + clamp(col0 + (i % cols), grid.cols));
      const view = new DataView(out.buffer, at + cells * 4);
      own.flat().forEach((v, i) => view.setFloat64(i * 8, v, true));
      files.set(regionFile(cx, cy), out);
      regions.push([cx, cy]);
    }
  }
  const patches = grid.patches ?? [];
  for (const p of patches) files.set(patchFile(p.id), patchBytes(p));
  const top: MapIndex & { readonly format: string } = {
    format: INDEX_FORMAT,
    ...index,
    cols: grid.cols,
    rows: grid.rows,
    cellM: grid.cellSize,
    patches: patches.map((p) => ({ id: p.id, x: p.x, y: p.y, cols: p.grid.cols, rows: p.grid.rows, cellM: p.grid.cellSize })),
    regions,
  };
  files.set(INDEX_FILE, new TextEncoder().encode(JSON.stringify(top)));
  return files;
}

/**
 * A map held by region (S2): which regions are in memory, and how far one is from a position. A region is one square of
 * CHUNK_CELLS cells. Loading the files is `app/stream.ts`.
 */
import type { Airport } from './airport';
import { CHUNK_CELLS, type GridPatch, type Region, type WorldGrid } from './grid';
import type { MapIndex, PatchInfo } from './mapFile';

export interface RegionWorld {
  /** One object for good: its loaded regions and patches change under it. */
  readonly grid: WorldGrid;
  /** Region side, world m. */
  readonly size: number;
  has(cx: number, cy: number): boolean;
  /** Adds a region together with the patches that touch it, so no lookup sees the one without the others. */
  add(region: Region, patches: readonly GridPatch[]): void;
  remove(cx: number, cy: number): void;
}

/** True where a patch covers any of region (cx, cy). */
export function patchTouches(p: PatchInfo, cx: number, cy: number, size: number): boolean {
  return p.x < (cx + 1) * size && p.x + p.cols * p.cellM > cx * size && p.y < (cy + 1) * size && p.y + p.rows * p.cellM > cy * size;
}

/** How far region (cx, cy) is from a point, in region sides, the larger of east-west and north-south: 0 inside it. */
export function regionDistance(cx: number, cy: number, x: number, y: number, size: number): number {
  return Math.max(0, cx * size - x, x - (cx + 1) * size, cy * size - y, y - (cy + 1) * size) / size;
}

/** True for the region holding a point and those around it, `reach` regions out. */
export function regionNear(cx: number, cy: number, x: number, y: number, size: number, reach: number): boolean {
  return Math.abs(cx - Math.floor(x / size)) <= reach && Math.abs(cy - Math.floor(y / size)) <= reach;
}

export function createRegionWorld(index: MapIndex, airports: readonly Airport[]): RegionWorld {
  const size = CHUNK_CELLS * index.cellM;
  const nx = Math.ceil(index.cols / CHUNK_CELLS);
  const ny = Math.ceil(index.rows / CHUNK_CELLS);
  const store: { nx: number; ny: number; at: (Region | undefined)[]; parts: readonly Region[] } = {
    nx,
    ny,
    // Filled, not just sized: an array with holes is slower to read.
    at: Array.from({ length: nx * ny }, (): Region | undefined => undefined),
    parts: [],
  };
  const grid = {
    cols: index.cols,
    rows: index.rows,
    cellSize: index.cellM,
    elevation: new Int16Array(0),
    terrain: new Uint8Array(0),
    water: new Uint8Array(0),
    airports,
    patches: [] as readonly GridPatch[],
    store,
  };
  const held = new Map<string, GridPatch>();

  /** The patches touching a loaded region, in the index's order: the first covering a point wins. */
  function relist(): void {
    store.parts = store.at.filter((r): r is Region => r !== undefined);
    const next = index.patches.flatMap((info) => {
      const p = held.get(info.id);
      if (p && store.parts.some((part) => patchTouches(info, (part as Region).cx, (part as Region).cy, size))) return [p];
      held.delete(info.id);
      return [];
    });
    // The same array while nothing changed, so what is filed from it stays.
    if (next.length !== grid.patches.length || next.some((p, i) => p !== grid.patches[i])) grid.patches = next;
  }

  return {
    grid,
    size,
    has: (cx, cy) => store.at[cy * nx + cx] !== undefined,
    add(region, patches) {
      for (const p of patches) if (!held.has(p.id)) held.set(p.id, p);
      store.at[region.cy * nx + region.cx] = region;
      relist();
    },
    remove(cx, cy) {
      store.at[cy * nx + cx] = undefined;
      relist();
    },
  };
}

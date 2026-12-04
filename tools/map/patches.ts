import type { CellCache } from './cache';
import { boundsOf, type BoxKm, type Placement } from './place';
import { buildSkeleton, DEFAULT_TERRAIN, type BuildWindow, type Skeleton, type SkeletonInput, type TerrainConfig } from './skeleton';
import type { GridSettings } from './types';

export interface PatchSpec {
  readonly id: string;
  readonly kind: 'airport' | 'city';
  readonly window: BuildWindow;
}

/**
 * Expand a box by a margin and snap it outward to the base grid, whose cell edges are at
 * `originKm + k * baseCellKm`, so patch edges land on base cell edges.
 */
export function snapWindow(b: BoxKm, marginKm: number, baseCellKm: number, originKm: { x: number; y: number } = { x: 0, y: 0 }): BuildWindow {
  const snapDown = (v: number, o: number): number => o + Math.floor((v - o) / baseCellKm + 1e-9) * baseCellKm;
  const snapUp = (v: number, o: number): number => o + Math.ceil((v - o) / baseCellKm - 1e-9) * baseCellKm;
  const l = snapDown(b.cx - b.w / 2 - marginKm, originKm.x);
  const bo = snapDown(b.cy - b.h / 2 - marginKm, originKm.y);
  const r = snapUp(b.cx + b.w / 2 + marginKm, originKm.x);
  const t = snapUp(b.cy + b.h / 2 + marginKm, originKm.y);
  return { left: l, bottom: bo, width: r - l, height: t - bo };
}

/** One patch per airport (its outline) and per city (its core). */
export function planPatches(pl: Placement, grid: GridSettings): PatchSpec[] {
  const baseKm = grid.baseCellM / 1000;
  const origin = { x: pl.box.cx - pl.box.w / 2, y: pl.box.cy - pl.box.h / 2 };
  const out: PatchSpec[] = [];
  for (const a of pl.airports) out.push({ id: a.airport.id, kind: 'airport', window: snapWindow(boundsOf(a.outline), grid.patchMarginKm, baseKm, origin) });
  for (const c of pl.cities) out.push({ id: c.city.id, kind: 'city', window: snapWindow(c.core, grid.patchMarginKm, baseKm, origin) });
  return out;
}

export interface Patch extends PatchSpec {
  readonly skeleton: Skeleton;
}

export interface Built {
  readonly base: Skeleton;
  readonly patches: readonly Patch[];
  /** Per grid ("base" and each patch id): whether its cell positions came from the cache. Empty without a cache. */
  readonly cacheHits: Readonly<Record<string, boolean>>;
}

/** The coarse base grid for the whole map plus a finer patch for every airport and city core. `cache` keeps each grid's real cell positions between builds. */
export function buildWithPatches(input: SkeletonInput, grid: GridSettings, cfg: TerrainConfig = DEFAULT_TERRAIN, cache?: (name: string) => CellCache): Built {
  const cacheHits: Record<string, boolean> = {};
  const run = (name: string, c: TerrainConfig, win?: BuildWindow): Skeleton => {
    const cc = cache?.(name);
    const sk = buildSkeleton(input, c, win, cc);
    if (cc) cacheHits[name] = cc.hit === true;
    return sk;
  };
  const base = run('base', { ...cfg, cellM: grid.baseCellM });
  const patches = planPatches(input.placement, grid).map((spec) => ({
    ...spec,
    skeleton: run(spec.id, { ...cfg, cellM: grid.patchCellM }, spec.window),
  }));
  return { base, patches, cacheHits };
}

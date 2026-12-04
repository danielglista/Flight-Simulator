import { SIDE_SWEEP_PALETTE, SLOPE_SATURATE_PX, SLOPE_SHADE, type SideLayer } from '../config/display';
import { TERRAIN_COLORS, WATER_DEEP, WATER_SHALLOW, waterColor } from '../config/palette';
import type { ScaleConfig } from '../config/scales';
import { groundAt, heightAt, partsOf, surfaceAt, waterLevelAt, type WorldGrid } from '../sim/world/grid';
import type { Slice } from '../sim/world/slice';
import { landColor } from './terrainColors';

/** Sideways offsets (world m, left of the heading) of the sample lines of a layer: evenly spaced from near to far, inclusive. */
export function laneOffsets(layer: Pick<SideLayer, 'nearM' | 'farM' | 'lanes'>): number[] {
  const n = Math.max(1, Math.floor(layer.lanes));
  if (n === 1) return [layer.nearM];
  return Array.from({ length: n }, (_, i) => layer.nearM + ((layer.farM - layer.nearM) * i) / (n - 1));
}

/**
 * Merges lane slices into their upper envelope: per column, the lane with the highest surface wins and
 * lends its ground, water and surface type. The first of equal lanes wins. Slices of different lengths
 * are cut to the shortest.
 */
export function envelope(slices: readonly Slice[]): Slice {
  const first = slices[0];
  if (!first) throw new Error('envelope needs at least one slice');
  const n = Math.min(...slices.map((s) => s.heightWorldM.length));
  const heightWorldM = new Float32Array(n);
  const groundWorldM = new Float32Array(n);
  const waterWorldM = new Float32Array(n);
  const surface = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let win = first;
    for (const s of slices) if ((s.heightWorldM[i] as number) > (win.heightWorldM[i] as number)) win = s;
    heightWorldM[i] = win.heightWorldM[i] as number;
    groundWorldM[i] = win.groundWorldM[i] as number;
    waterWorldM[i] = win.waterWorldM[i] as number;
    surface[i] = win.surface[i] as number;
  }
  return { heightWorldM, groundWorldM, waterWorldM, surface };
}

/**
 * Brightness factor for a column from the screen rows of its neighbors (y grows downward). Ground rising
 * toward the right faces the light at the left and is lighter; flat ground is 1. `strength` scales the effect.
 */
export function slopeShade(prevY: number, nextY: number, strength = 1): number {
  const slopePx = (prevY - nextY) / 2;
  const t = Math.min(1, Math.max(-1, slopePx / SLOPE_SATURATE_PX));
  return 1 + SLOPE_SHADE * strength * t;
}

/**
 * One column of the terrain sweep. Samples run from near (0) to far; `rowAt` is the screen row of the ground there
 * (y grows downward). Only what rises above everything nearer is seen: `paint` gets that strip, rows [top, top + height).
 * `crest` says the row just under the strip is a ridge line: the ground between dipped at least `edgePx` out of sight.
 */
export function sweepColumn(
  samples: number,
  rowAt: (i: number) => number,
  bottom: number,
  edgePx: number,
  paint: (i: number, top: number, height: number, crest: boolean) => void,
): void {
  let top = bottom;
  let dip = 0;
  for (let i = 0; i < samples && top > 0; i++) {
    const y = Math.max(0, rowAt(i));
    if (y < top) {
      paint(i, y, top - y, dip >= edgePx);
      top = y;
      dip = 0;
    } else dip = Math.max(dip, y - top);
  }
}

/** Samples per side of a cached square, and how many squares are kept before starting over. */
const TILE = 32;
const MAX_TILES = 1024;

/** An opaque color as one pixel of an ImageData read as 32-bit words (red in the low byte). */
export const packRgb = (r: number, g: number, b: number): number =>
  (0xff000000 | (Math.min(255, Math.round(b)) << 16) | (Math.min(255, Math.round(g)) << 8) | Math.min(255, Math.round(r))) >>> 0;

/** The terrain as the sweep reads it: worked out once per point of a world-aligned lattice, then looked up. */
export interface SweepSamples {
  /** Forgets everything if what is loaded changed. Call before each drawing. */
  refresh(): void;
  /** Height of what is on top, WORLD meters, blended between lattice points. */
  height(x: number, y: number): number;
  /** Map color of the lattice square holding (x, y), packed as by `packRgb`. */
  color(x: number, y: number): number;
}

/** Lattice points are `cell` m apart, at the centers of a grid's cells when `cell` is its cell size. */
export function createSweepSamples(grid: WorldGrid, scale: ScaleConfig, cell: number): SweepSamples {
  interface Tile {
    readonly height: Float32Array; // NaN: not worked out yet
    readonly color: Uint32Array; // 0: not worked out yet
  }
  const tiles = new Map<number, Tile>();
  let seen = partsOf(grid);
  // Neighboring lookups mostly land in the same square, so the last one is kept at hand.
  let lastKey = NaN;
  let last: Tile | undefined;

  function tileOf(ix: number, iy: number): Tile {
    const key = Math.floor(ix / TILE) * 1e6 + Math.floor(iy / TILE);
    if (key === lastKey && last) return last;
    let t = tiles.get(key);
    if (!t) {
      if (tiles.size >= MAX_TILES) tiles.clear();
      tiles.set(key, (t = { height: new Float32Array(TILE * TILE).fill(NaN), color: new Uint32Array(TILE * TILE) }));
    }
    lastKey = key;
    last = t;
    return t;
  }
  const slot = (ix: number, iy: number): number => (iy & (TILE - 1)) * TILE + (ix & (TILE - 1));

  function heightPoint(ix: number, iy: number): number {
    const t = tileOf(ix, iy);
    const i = slot(ix, iy);
    let h = t.height[i] as number;
    if (Number.isNaN(h)) {
      h = heightAt(grid, scale, (ix + 0.5) * cell, (iy + 0.5) * cell);
      t.height[i] = h;
    }
    return h;
  }

  return {
    refresh() {
      const now = partsOf(grid);
      if (now !== seen) {
        tiles.clear();
        last = undefined;
      }
      seen = now;
    },
    height(x, y) {
      const fx = x / cell - 0.5;
      const fy = y / cell - 0.5;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const south = heightPoint(ix, iy) * (1 - tx) + heightPoint(ix + 1, iy) * tx;
      const north = heightPoint(ix, iy + 1) * (1 - tx) + heightPoint(ix + 1, iy + 1) * tx;
      return south * (1 - ty) + north * ty;
    },
    color(x, y) {
      const ix = Math.floor(x / cell);
      const iy = Math.floor(y / cell);
      const t = tileOf(ix, iy);
      const i = slot(ix, iy);
      let c = t.color[i] as number;
      if (c === 0) {
        const cx = (ix + 0.5) * cell;
        const cy = (iy + 0.5) * cell;
        const bed = groundAt(grid, scale, cx, cy);
        const level = waterLevelAt(grid, scale, cx, cy);
        const rgb =
          level > bed
            ? waterColor((level - bed) * scale.altitude)
            : landColor(grid, scale, surfaceAt(grid, cx, cy), Math.floor(cx / grid.cellSize), Math.floor(cy / grid.cellSize));
        c = packRgb(rgb[0], rgb[1], rgb[2]);
        t.color[i] = c;
      }
      return c;
    },
  };
}

const PALETTE: readonly number[] = [...Object.values(TERRAIN_COLORS), WATER_SHALLOW, WATER_DEEP].flatMap((c) =>
  SIDE_SWEEP_PALETTE.shades.map((k) => packRgb(c[0] * k, c[1] * k, c[2] * k)),
);
const snapped = new Map<number, number>();

/** The palette color nearest a packed color, weighting the channels about as the eye does. */
export function snapToPalette(color: number): number {
  let best = snapped.get(color);
  if (best === undefined) {
    const off = (p: number, shift: number): number => (((p >> shift) & 255) - ((color >> shift) & 255)) ** 2;
    const distance = (p: number): number => 2 * off(p, 0) + 4 * off(p, 8) + 3 * off(p, 16);
    best = PALETTE.reduce((a, b) => (distance(b) < distance(a) ? b : a));
    snapped.set(color, best);
  }
  return best;
}

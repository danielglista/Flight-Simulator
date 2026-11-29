import { describe, expect, it } from 'vitest';
import { CHUNK_CELLS, createGrid, groundAt, heightAt, surfaceAt, waterLevelAt, type WorldGrid } from '../src/sim/world/grid';
import { INDEX_FILE, parseIndex, parsePatch, parseRegion, patchFile, regionFile } from '../src/sim/world/mapFile';
import { createObstacles } from '../src/sim/world/obstacles';
import { createRegionWorld, patchTouches } from '../src/sim/world/regions';
import { splitMap } from '../tools/map/split';
import { colorChunk } from '../src/views/terrainColors';

const scale = { altitude: 5, geoDistance: 25 };
/** The border between the two regions, world m. */
const B = CHUNK_CELLS * 20;

/** Two regions side by side: hills, a lake, a patch and a building, all across the border. */
function whole(): WorldGrid {
  const grid = createGrid(CHUNK_CELLS + 40, 60, 20);
  for (let i = 0; i < grid.elevation.length; i++) {
    const col = i % grid.cols;
    grid.elevation[i] = ((col * 37 + Math.floor(i / grid.cols) * 11) % 90) - 10;
    grid.terrain[i] = 1 + (col % 4);
    grid.water[i] = col % 5 === 0 ? 3 : 0;
  }
  const fine = createGrid(40, 40, 10);
  fine.elevation.fill(70);
  return {
    ...grid,
    patches: [{ id: 'p', x: B - 200, y: 200, grid: fine }],
    buildings: [{ x: B + 4, y: 900, width: 40, depth: 10, angle: 90, height: 8, style: 0 }],
  };
}

function split(grid: WorldGrid) {
  const files = splitMap({ index: { scales: scale, buildingHeightScale: 3, airports: [] }, grid });
  const file = (name: string): ArrayBuffer => new Uint8Array(files.get(name)!).buffer;
  const index = parseIndex(JSON.parse(new TextDecoder().decode(files.get(INDEX_FILE))));
  const world = createRegionWorld(index, []);
  const patches = index.patches.map((p) => parsePatch(file(patchFile(p.id)), p));
  const load = (cx: number): void => {
    world.add(parseRegion(file(regionFile(cx, 0))), patches.filter((_, i) => patchTouches(index.patches[i]!, cx, 0, world.size)));
  };
  return { index, world, load };
}

const near = [-300, -30, -10.5, -10, -0.01, 0, 0.01, 9.9, 10, 30, 300];

describe('a map held by region (S2)', () => {
  const plain = whole();
  const lookups = (grid: WorldGrid, x: number, y: number) => [heightAt(grid, scale, x, y), groundAt(grid, scale, x, y), waterLevelAt(grid, scale, x, y), surfaceAt(grid, x, y)];

  it('looks up the same as the whole grid, across the border', () => {
    const { index, world, load } = split(plain);
    expect(index.regions).toEqual([[0, 0], [1, 0]]);
    load(0);
    load(1);
    for (const d of near) for (const y of [5, 205, 600, 1195]) expect(lookups(world.grid, B + d, y), `${d} ${y}`).toEqual(lookups(plain, B + d, y));
    for (const cx of [0, 1]) expect(colorChunk(world.grid, scale, cx, 0)).toEqual(colorChunk(plain, scale, cx, 0));
    expect(createObstacles(world.grid, scale)(B - 10, 900)).toBe(createObstacles(plain, scale)(B - 10, 900));
  });

  it('needs no neighbor for a lookup inside a loaded region', () => {
    for (const cx of [0, 1]) {
      const { world, load } = split(plain);
      load(cx);
      for (const d of near.filter((d) => (cx === 0 ? d < 0 : d >= 0))) {
        for (const y of [5, 205, 600]) expect(lookups(world.grid, B + d, y), `${cx} ${d} ${y}`).toEqual(lookups(plain, B + d, y));
      }
    }
  });

  it('reads as flat and dry where nothing is loaded, and forgets what it drops', () => {
    const { world, load } = split(plain);
    load(1);
    const hit = createObstacles(world.grid, scale);
    expect(heightAt(world.grid, scale, 100, 600)).toBe(0);
    expect(hit(B + 4, 900)).toBeGreaterThan(0);
    world.remove(1, 0);
    expect(hit(B + 4, 900)).toBeNaN();
    expect(world.grid.patches).toEqual([]);
  });
});

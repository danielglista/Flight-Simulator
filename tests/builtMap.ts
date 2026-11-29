// The built map with every region loaded. Its files are inlined: tests have no file access.
import indexJson from '../public/maps/mid-atlantic/index.json';
import type { GridPatch } from '../src/sim/world/grid';
import { parseIndex, parsePatch, parseRegion, patchFile, regionFile } from '../src/sim/world/mapFile';
import { midAtlanticAirports } from '../src/sim/world/midAtlantic';
import { createRegionWorld } from '../src/sim/world/regions';

const files = import.meta.glob('../public/maps/mid-atlantic/*.bin', { query: '?inline', eager: true, import: 'default' }) as Record<string, string>;

export function mapBytes(name: string): ArrayBuffer {
  const url = files[`../public/maps/mid-atlantic/${name}`];
  if (!url) throw new Error(`No map file ${name}`);
  return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;
}

export const index = parseIndex(indexJson);
export const patchesOfMap = (): GridPatch[] => index.patches.map((p) => parsePatch(mapBytes(patchFile(p.id)), p));

/** The grid as the game holds it, plus all that stands on it in one list each. */
export function builtMap() {
  const world = createRegionWorld(index, midAtlanticAirports(index));
  const patches = patchesOfMap();
  const regions = index.regions.map(([cx, cy]) => parseRegion(mapBytes(regionFile(cx, cy))));
  for (const region of regions) world.add(region, patches);
  const grid = {
    ...world.grid,
    buildings: regions.flatMap((r) => r.buildings ?? []),
    roads: regions.flatMap((r) => r.roads ?? []),
    landmarks: regions.flatMap((r) => r.landmarks ?? []),
  };
  return { grid, scale: index.scales };
}

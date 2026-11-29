/** Loads the regions around a position and drops far ones (S2). The files are read by `sim/world/mapFile.ts`. */
import { STREAM_REQUIRE, STREAM_RING, STREAM_RING_SMALL } from '../config/map';
import type { GridPatch, Region } from '../sim/world/grid';
import { parsePatch, parseRegion, patchFile, regionFile, type MapIndex, type PatchInfo } from '../sim/world/mapFile';
import { patchTouches, regionDistance, regionNear, type RegionWorld } from '../sim/world/regions';

export interface RegionStream {
  /**
   * Call every frame with where the plane is, or is about to be put: asks for the ring around it, drops what is far,
   * and says whether everything the sim may read there is in.
   */
  need(x: number, y: number): boolean;
  /** Resolves once the whole ring around a position is in: for the start, behind the cover. */
  settle(x: number, y: number, onProgress?: (done: number) => void): Promise<void>;
  /** A debug setting: a ring small enough to load and drop on the small map. */
  small: boolean;
}

export async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  return response.arrayBuffer();
}

export function createStream(
  world: RegionWorld,
  index: MapIndex,
  load: (file: string) => Promise<ArrayBuffer>,
  onError: (error: unknown) => void,
): RegionStream {
  const { size } = world;
  const key = (cx: number, cy: number): string => `${cx},${cy}`;
  /** Asked for and not yet in the world. A failed one stays, so it is not asked for again every frame. */
  const loading = new Map<string, Promise<void>>();
  const arrived: { readonly region: Region; readonly patches: readonly GridPatch[] }[] = [];
  const patchFiles = new Map<string, Promise<GridPatch>>();

  const patch = (info: PatchInfo): Promise<GridPatch> => {
    let p = patchFiles.get(info.id);
    if (!p) patchFiles.set(info.id, (p = load(patchFile(info.id)).then((b) => parsePatch(b, info))));
    return p;
  };

  function request(cx: number, cy: number): void {
    const wanted = Promise.all([
      load(regionFile(cx, cy)).then(parseRegion),
      Promise.all(index.patches.filter((p) => patchTouches(p, cx, cy, size)).map(patch)),
    ]).then(([region, patches]) => {
      arrived.push({ region, patches });
    });
    loading.set(key(cx, cy), wanted);
    wanted.catch(onError);
  }

  function publish(): void {
    const next = arrived.shift();
    if (!next) return;
    loading.delete(next.region.id);
    world.add(next.region, next.patches);
  }

  const stream: RegionStream = {
    small: false,
    need(x, y) {
      const ring = stream.small ? STREAM_RING_SMALL : STREAM_RING;
      let dropped = false;
      for (const [cx, cy] of index.regions) {
        const d = regionDistance(cx, cy, x, y, size);
        if (d < ring.load) {
          if (!world.has(cx, cy) && !loading.has(key(cx, cy))) request(cx, cy);
        } else if (d >= ring.drop && world.has(cx, cy)) {
          world.remove(cx, cy);
          dropped = true;
        }
      }
      for (let i = arrived.length - 1; i >= 0; i--) {
        const { region } = arrived[i] as (typeof arrived)[number];
        if (regionDistance(region.cx, region.cy, x, y, size) < ring.drop) continue;
        arrived.splice(i, 1);
        loading.delete(region.id);
        dropped = true;
      }
      // A patch no region here or on its way touches is let go with the rest.
      if (dropped) {
        for (const info of index.patches) {
          if (!index.regions.some(([cx, cy]) => (world.has(cx, cy) || loading.has(key(cx, cy))) && patchTouches(info, cx, cy, size))) patchFiles.delete(info.id);
        }
      }
      const ready = (): boolean => index.regions.every(([cx, cy]) => !regionNear(cx, cy, x, y, size, STREAM_REQUIRE) || world.has(cx, cy));
      // In flight, one a frame, so their first use is spread out; while waiting, all at once.
      if (ready()) publish();
      else while (arrived.length > 0) publish();
      return ready();
    },
    async settle(x, y, onProgress) {
      stream.need(x, y);
      let done = 0;
      const all = [...loading.values()];
      await Promise.all(all.map((p) => p.then(() => onProgress?.(++done / all.length))));
      while (arrived.length > 0) publish();
    },
  };
  return stream;
}

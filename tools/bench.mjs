// node tools/bench.mjs: the scaling check (S1). Times map lookups on the built map and on a synthetic USA-size load.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = async (p) => (await runnerImport(join(root, p))).module;
const { parseIndex, parsePatch, parseRegion, patchFile, regionFile } = await load('src/sim/world/mapFile.ts');
const { midAtlanticAirports } = await load('src/sim/world/midAtlantic.ts');
const { createRegionWorld } = await load('src/sim/world/regions.ts');
const { sliceAlong } = await load('src/sim/world/slice.ts');
const { bucketsOf, heightAt } = await load('src/sim/world/grid.ts');
const { BUCKET_M, createObstacles } = await load('src/sim/world/obstacles.ts');
const { sliceWindow, SIDE_ZOOM_LEVELS, DEFAULT_SIDE_ZOOM } = await load('src/views/sideCamera.ts');
const { CANVAS_PANELS, SIDE_BUILDING_BESIDE_M, SIDE_LAYERS } = await load('src/config/display.ts');

/** The median of many runs, so a garbage collection or a busy moment does not decide the figure. */
const time = (label, f, reps = 101) => {
  for (let i = 0; i < 20; i++) f();
  const runs = Array.from({ length: reps }, () => {
    const t = performance.now();
    f();
    return performance.now() - t;
  }).sort((a, b) => a - b);
  console.log(`${label.padEnd(52)} ${runs[reps >> 1].toFixed(3).padStart(9)} ms`);
};

// The built map with every region loaded.
const bytes = (name) => {
  const file = readFileSync(join(root, 'public/maps/mid-atlantic', name));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
};
const index = parseIndex(JSON.parse(readFileSync(join(root, 'public/maps/mid-atlantic/index.json'), 'utf8')));
const scale = index.scales;
const world = createRegionWorld(index, midAtlanticAirports(index));
const loadedPatches = index.patches.map((p) => parsePatch(bytes(patchFile(p.id)), p));
const regions = index.regions.map(([cx, cy]) => parseRegion(bytes(regionFile(cx, cy))));
for (const r of regions) world.add(r, loadedPatches);
// The game's own grid object, not a copy of it, which would time differently. What stands on it, in one list each:
const real = world.grid;
const standing = { buildings: regions.flatMap((r) => r.buildings), landmarks: regions.flatMap((r) => r.landmarks) };

// The USA load: copies of the real map's things laid out in an 8 x 8 block of maps, about 125 x 120 km.
const width = real.cols * real.cellSize;
const height = real.rows * real.cellSize;
const shift = (n) => ({ dx: (n % 8) * width, dy: (Math.floor(n / 8) % 8) * height });
/** Where the nth of the copies that are only there to be passed over goes: never in the first map. */
const elsewhere = (n) => shift(1 + (n % 63));
const spread = (n) => ({ dx: elsewhere(n).dx + ((n * 977) % width), dy: elsewhere(n).dy + ((n * 613) % height) });

const airports = [...real.airports];
for (let n = 0; airports.length < 400; n++) {
  const a = real.airports[n % real.airports.length];
  const { dx, dy } = spread(n);
  airports.push({ ...a, minX: dx, maxX: dx + (a.maxX - a.minX), minY: dy, maxY: dy + (a.maxY - a.minY) });
}
const patches = [...real.patches];
for (let n = 0; patches.length < 400; n++) {
  const p = real.patches[n % real.patches.length];
  const { dx, dy } = spread(n + 400);
  patches.push({ ...p, x: dx, y: dy });
}
const buildings = Array.from({ length: 1_000_000 }, (_, i) => {
  const b = standing.buildings[i % standing.buildings.length];
  const { dx, dy } = shift(Math.floor(i / standing.buildings.length));
  return { ...b, x: b.x + dx, y: b.y + dy };
});
const moved = (l, dx, dy) => {
  const run = (p, stride) => p.map((v, i) => (i % stride === 0 ? v + dx : i % stride === 1 ? v + dy : v));
  const at = (o) => ({ ...o, x: o.x + dx, y: o.y + dy });
  return {
    ...at(l),
    solids: l.solids.map((s) => ({ ...at(s), ...(s.points ? { points: run(s.points, 2) } : {}) })),
    decor: l.decor.map((d) => (d.points ? { ...d, points: run(d.points, 2) } : at(d))),
    ...(l.wires ? { wires: l.wires.map((w) => ({ ...w, points: run(w.points, 3) })) } : {}),
    ...(l.posts ? { posts: at(l.posts) } : {}),
  };
};
const landmarks = Array.from({ length: 2600 }, (_, i) => {
  const { dx, dy } = shift(Math.floor(i / standing.landmarks.length));
  return moved(standing.landmarks[i % standing.landmarks.length], dx, dy);
});
// The same terrain, with everything that stands on it in one part.
const usa = { ...real, airports, patches, buildings, landmarks, store: { ...real.store, parts: [{ buildings, landmarks }] } };

// Over Philadelphia, heading northeast.
const craft = { x: 11194, y: 11778, heading: 0.7 };
const view = CANVAS_PANELS.side.internal;

for (const [name, grid, { buildings, landmarks }] of [['built map', real, standing], ['USA load', usa, usa]]) {
  console.log(`\n${name}: ${grid.airports.length} airports, ${grid.patches.length} patches, ${buildings.length} buildings, ${landmarks.length} landmarks`);
  time('side-view terrain: 12 slices x 800 samples', () => {
    for (let l = 0; l < 12; l++) sliceAlong(grid, scale, { x: craft.x, y: craft.y + l * 50 }, craft.heading, 4000, 800);
  });
  time('1000 heightAt', () => {
    for (let i = 0; i < 1000; i++) heightAt(grid, scale, craft.x + i, craft.y);
  });
  const obstacleAt = createObstacles(grid, scale);
  time('1000 obstacleAt', () => {
    for (let i = 0; i < 1000; i++) obstacleAt(craft.x + i, craft.y);
  });
  const filed = bucketsOf(buildings, BUCKET_M, (b) => ({ minX: b.x, minY: b.y, maxX: b.x, maxY: b.y }));
  for (const [zoomName, zoom] of [['default zoom', DEFAULT_SIDE_ZOOM], ['widest zoom', SIDE_ZOOM_LEVELS.findIndex((m) => m === Math.max(...SIDE_ZOOM_LEVELS))]]) {
    // One frame's queries, as sideBuildings makes them: three skylines, then beside and crossed.
    const main = { w: sliceWindow(craft, view, zoom), lo: -SIDE_BUILDING_BESIDE_M, hi: SIDE_BUILDING_BESIDE_M };
    const bands = [...SIDE_LAYERS.map((l) => ({ w: sliceWindow(craft, view, zoom, l.k), lo: l.nearM, hi: l.farM })), main, main];
    let found = 0;
    time(`side-view building scan, ${zoomName}`, () => {
      found = 0;
      for (const { w, lo, hi } of bands) found += filed.within(w.origin, w.heading, -101, w.length + 101, lo - 1, hi + 1).length;
    });
    console.log(`    (${found} buildings read)`);
  }
}

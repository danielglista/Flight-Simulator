// node tools/build-map.mjs [geoDistance] [baseCellM] [patchCellM] [--no-cache]  -> tools/out/mid-atlantic-1-<geo>/ (an index and one
// file per region and patch), also written to public/maps/mid-atlantic/ at the scales in scales.json; a shaded preview
// PNG and a guardrail report.
// Needs tools/raw/ne_10m_*.geojson and tools/raw/etopo_<col>_<row>.tile (see data/map/SOURCES.md).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { runnerImport } from 'vite';
import { encodePng } from './png.mjs';
import { cacheKey, cellStore } from './cache.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = join(root, 'tools', 'raw');
const outDir = join(root, 'tools', 'out');
const readJson = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
// Per-stage timing: each lap prints the seconds since the previous one.
const timeStart = Date.now();
let timeLast = timeStart;
const lap = (name) => {
  const now = Date.now();
  console.log(`  [time] ${name}: ${((now - timeLast) / 1000).toFixed(1)} s`);
  timeLast = now;
};
const load = async (p) => (await runnerImport(join(root, p))).module;

const { validateScales, validatePlaces, validateWater, validateDistricts, validateRoads, validateLandmarks, validateTowns, validateKit } = await load('tools/map/validate.ts');
const { placeAll, groundLocalKm } = await load('tools/map/place.ts');
const { buildWithPatches } = await load('tools/map/patches.ts');
const { runGuardrails } = await load('tools/map/guard.ts');
const { readDbfField, readPolylines } = await load('tools/map/shapefile.ts');
const { buildRoads, roadClass, roadLength, joinLines, splitAtWater } = await load('tools/map/roads.ts');
const { cellAt } = await load('tools/map/skeleton.ts');
const { Terrain } = await load('src/sim/world/terrain.ts');
const { growConvex } = await load('src/sim/world/polygon.ts');
const { generateBuildings, createRoadDistance, inRing } = await load('tools/map/buildings.ts');
const { project, unproject } = await load('tools/map/project.ts');
const { buildLandmarks, landmarkClear } = await load('tools/map/landmarks.ts');
const { districtCode } = await load('tools/map/districts.ts');
const { townArea, townRing, townCenter, placeKit, kitLandmarks, kitClear } = await load('tools/map/towns.ts');
const { groundAt } = await load('src/sim/world/grid.ts');
const { ROAD_WIDTH_M } = await load('src/config/map.ts');
const { renderTerrain, renderCrop, renderLayered } = await load('tools/map/shade.ts');
const { decodeFloatPredictorTile, sampleElevation } = await load('tools/map/tiff.ts');
const { splitMap } = await load('tools/map/split.ts');
const { midAtlanticAirports } = await load('src/sim/world/midAtlantic.ts');
const { withAirports } = await load('src/sim/world/placeAirports.ts');

lap('load modules');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const geo = Number(args[0] ?? 25);

const sf = validateScales(readJson('data/map/scales.json'));
const places = validatePlaces(readJson('data/map/places.json'));
const checks = readJson('data/map/checks.json').checks;
const water = validateWater(readJson('data/map/water.json'));
const { districts, types: districtTypes } = validateDistricts(readJson('data/map/districts.json'), places.cities.map((c) => c.id));
const landmarksFile = validateLandmarks(readJson('data/map/landmarks.json'), places.cities.map((c) => c.id));
const towns = validateTowns(readJson('data/map/towns.json'));
const kit = validateKit(readJson('data/map/kit.json'));
const scales = { ...sf.scales, geoDistance: geo };
const grid = { ...sf.grid, baseCellM: Number(args[1] ?? sf.grid.baseCellM), patchCellM: Number(args[2] ?? sf.grid.patchCellM) };
const tag = `1-${geo}`;

const roadsConfig = validateRoads(readJson('data/map/roads.json'));

// ---- inputs ----
for (const ext of ['shp', 'dbf']) {
  if (!existsSync(join(raw, `${roadsConfig.source}.${ext}`))) {
    console.error(`Missing tools/raw/${roadsConfig.source}.${ext}. See data/map/SOURCES.md.`);
    process.exit(1);
  }
}
const roadNames = readDbfField(new Uint8Array(readFileSync(join(raw, `${roadsConfig.source}.dbf`))), 'FULLNAME');
const roadLines = readPolylines(new Uint8Array(readFileSync(join(raw, `${roadsConfig.source}.shp`))), roadNames, (n) => roadClass(n, roadsConfig) !== null);
for (const f of ['ne_10m_land.geojson', 'ne_10m_lakes.geojson', 'ne_10m_rivers_north_america.geojson']) {
  if (!existsSync(join(raw, f))) {
    console.error(`Missing tools/raw/${f}. See data/map/SOURCES.md for where to get it.`);
    process.exit(1);
  }
}
const geojson = (f) => JSON.parse(readFileSync(join(raw, f), 'utf8'));
const polys = (fc) =>
  fc.features.flatMap((ft) => {
    const g = ft.geometry;
    if (!g) return [];
    if (g.type === 'Polygon') return [{ rings: g.coordinates }];
    if (g.type === 'MultiPolygon') return g.coordinates.map((rings) => ({ rings }));
    return [];
  });
const rivers = geojson('ne_10m_rivers_north_america.geojson').features.flatMap((ft) => {
  const g = ft.geometry;
  if (!g) return [];
  const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  const name = ft.properties?.name ?? null;
  return lines.map((line) => ({ name, major: Boolean(name), line }));
});
const land = polys(geojson('ne_10m_land.geojson'));
const lakes = polys(geojson('ne_10m_lakes.geojson'));

// ETOPO 2022 60 arc-second tiles: 256 x 256 samples each, columns 23 to 25, rows 11 to 12 of the global 21600 x 10800 grid.
const TILE = 256;
const TX = [23, 24, 25];
const TY = [11, 12];
const cols = TX.length * TILE;
const rowsN = TY.length * TILE;
const data = new Float32Array(cols * rowsN);
for (const ty of TY) {
  for (const tx of TX) {
    const f = join(raw, `etopo_${tx}_${ty}.tile`);
    if (!existsSync(f)) {
      console.error(`Missing ${f}. See data/map/SOURCES.md.`);
      process.exit(1);
    }
    const tile = decodeFloatPredictorTile(new Uint8Array(inflateSync(readFileSync(f))), TILE, TILE);
    for (let y = 0; y < TILE; y++) data.set(tile.subarray(y * TILE, (y + 1) * TILE), ((ty - TY[0]) * TILE + y) * cols + (tx - TX[0]) * TILE);
  }
}
const step = 1 / 60;
const elev = { cols, rows: rowsN, data, west: -180 + (TX[0] * TILE) * step, north: 90 - (TY[0] * TILE) * step, step };
const elevationAt = (lat, lon) => sampleElevation(elev, lat, lon);
lap('read inputs');

// ---- build ----
const t0 = Date.now();
const placement = placeAll(scales, sf.box, sf.warp, places);
lap('place (warp)');
for (const st of placement.field.stamps) {
  const asked = places.airports.find((a) => a.id === st.id)?.stampFadeKm;
  console.log(`stamp ${st.id}: land bends to meet it over ${st.fadeKm.toFixed(2)} km world${asked !== undefined && st.fadeKm > asked + 1e-9 ? ` (lengthened from ${asked} so it does not fold)` : ''}`);
}
// Cell positions (the slow warp inverse) are cached while the warp inputs stay the same; --no-cache skips it.
const fileBytes = (p) => readFileSync(join(root, p));
const cache = process.argv.includes('--no-cache')
  ? undefined
  : cellStore(join(outDir, 'cache'), cacheKey([fileBytes('data/map/scales.json'), fileBytes('data/map/places.json'), JSON.stringify(sf.box), JSON.stringify(sf.warp), ...['warp', 'stamp', 'place'].map((f) => fileBytes(`tools/map/${f}.ts`)), geo]));
const built = buildWithPatches({ placement, box: sf.box, land, lakes, rivers, elevationAt, water, districts, towns }, grid, undefined, cache);
const sk = built.base;
const hits = Object.entries(built.cacheHits);
lap(`terrain grids (base + patches)${cache ? `, cache hit ${hits.filter(([, h]) => h).length} of ${hits.length}${hits.some(([, h]) => !h) ? ` (miss: ${hits.filter(([, h]) => !h).map(([n]) => n).join(', ')})` : ''}` : ', no cache'}`);
const results = runGuardrails(sk, placement, scales.altitude, checks);
// Airports are checked again on their fine patch, where the ground is exact.
for (const p of built.patches) {
  if (p.kind !== 'airport') continue;
  const a = placement.airports.find((x) => x.airport.id === p.id);
  for (const r of runGuardrails(p.skeleton, { ...placement, airports: [a], cities: [] }, scales.altitude, [])) {
    if (r.name === `${p.id} dry` || r.name === `${p.id} flat`) results.push({ ...r, name: `${r.name} (${grid.patchCellM} m patch)` });
  }
}
lap('guardrails');
console.log(`1:${geo}: base ${sk.grid.cols} x ${sk.grid.rows} cells at ${grid.baseCellM} m, plus ${built.patches.length} patches at ${grid.patchCellM} m, built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const p of built.patches) console.log(`  patch ${p.id} (${p.kind}): ${p.skeleton.grid.cols} x ${p.skeleton.grid.rows} cells`);

for (const p of built.patches) {
  if (p.kind !== 'city') continue;
  const q = p.skeleton;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < q.grid.elevation.length; i++) if (q.land[i] && !q.grid.water[i]) { lo = Math.min(lo, q.grid.elevation[i]); hi = Math.max(hi, q.grid.elevation[i]); }
  console.log(`  ${p.id} core patch: land elevation ${lo} to ${hi} m real`);
}

// Highways, with bridges where the finest grid covering a point says water.
const layersFine = [...built.patches.map((p) => p.skeleton), sk];
const wet = (x, y) => {
  for (const k of layersFine) {
    const i = cellAt(k, sk.originKm.x + x / 1000, sk.originKm.y + y / 1000);
    if (i >= 0) return !k.land[i] || k.grid.water[i] > 0;
  }
  return false;
};
// Round New York and Boston the public coastline is rough, and a road that runs along a shore can sit in the drawn water. Move each wet
// point of a road that is not a named bridge to dry land nearby; a crossing that stays wet and is short is a bridge, a long
// one (or a tunnel) is cut. Tunnels run underwater and are left out.
const NY_REGION = { w: -74.6, e: -73.5, s: 40.4, n: 41.15 };
const SNAP_R_M = 600;
const DROP_M = 400;
const BRIDGE_NAME = /Brg|Bridge|Xing|Skwy|Viaduct|Tunl|Tunnel \(/;
const isTunnel = (n) => /Tunl|Tunnel \(/.test(n);
const TUNNEL_ROADS = /^(I- 495|State Rte 495|I- 78|I- 478|I- 278)$/;
const TUNNEL_MOUTHS = [[-74.012, 40.762], [-74.026, 40.727], [-73.968, 40.747], [-74.011, 40.693]]; // lon, lat
const BOS_REGION = { w: -71.3, e: -70.9, s: 42.2, n: 42.5 };
const inRegion = (p) => [NY_REGION, BOS_REGION].some((r) => p[0] > r.w && p[0] < r.e && p[1] > r.s && p[1] < r.n);
const nyLocal = (lon, lat) => { const r = project(lat, lon), w = placement.field.toWorld(r.x, r.y); return [(w.x - sk.originKm.x) * 1000, (w.y - sk.originKm.y) * 1000]; };
const nyLonLat = (x, y) => { const r = placement.field.toReal(sk.originKm.x + x / 1000, sk.originKm.y + y / 1000), g = unproject(r.x, r.y); return [g.lon, g.lat]; };
const dry = (x, y) => !wet(x, y) && [[30, 0], [-30, 0], [0, 30], [0, -30]].every(([dx, dy]) => !wet(x + dx, y + dy));
const snapTo = (x, y, from) => {
  if (dry(x, y)) return [x, y];
  for (let r = 20; r <= SNAP_R_M; r += 20) {
    let best = null, bd = Infinity;
    for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 12, px = x + r * Math.cos(a), py = y + r * Math.sin(a);
      if (!dry(px, py)) continue;
      const d = from ? Math.hypot(px - from[0], py - from[1]) : 0;
      if (d < bd) { bd = d; best = [px, py]; }
    }
    if (best) return best;
  }
  return null;
};
let droppedCrossings = 0;
const fitted = joinLines(roadLines.filter((l) => !isTunnel(l.name))).flatMap((l) => {
  if (BRIDGE_NAME.test(l.name) || !l.line.some(inRegion)) return [l];
  const world = []; // world m, a point at least every 50 m
  for (let i = 0; i < l.line.length; i++) {
    const b = nyLocal(l.line[i][0], l.line[i][1]);
    if (i === 0) { world.push(b); continue; }
    const a = world[world.length - 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 50));
    for (let k = 1; k <= n; k++) world.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const chains = [];
  let chain = [], from = null;
  for (const w of world) {
    const q = snapTo(w[0], w[1], from);
    if (!q) { if (chain.length > 1) chains.push(chain); chain = []; continue; }
    from = q; chain.push(q);
  }
  if (chain.length > 1) chains.push(chain);
  const lines = [];
  for (const c of chains) {
    let cur = [];
    for (const part of splitAtWater(c, wet, 5)) {
      const len = part.points.reduce((t, p, k) => (k ? t + Math.hypot(p[0] - part.points[k - 1][0], p[1] - part.points[k - 1][1]) : 0), 0);
      const at0 = part.bridge ? nyLonLat(...part.points[0]) : null;
      const tunnel = at0 && TUNNEL_ROADS.test(l.name) && TUNNEL_MOUTHS.some(([lo, la]) => Math.hypot((at0[0] - lo) * 0.76, at0[1] - la) < 0.02);
      if (part.bridge && (len > DROP_M || tunnel)) { if (cur.length > 1) lines.push(cur); cur = []; droppedCrossings++; continue; }
      cur.push(...(cur.length ? part.points.slice(1) : part.points));
    }
    if (cur.length > 1) lines.push(cur);
  }
  return lines.map((line) => ({ name: l.name, line: line.map(([x, y]) => nyLonLat(x, y)) }));
});
console.log(`roads fitted to the coast: ${droppedCrossings} long crossings cut`);
lap('roads: fit to coast');
const roads = buildRoads({ lines: fitted, config: roadsConfig, toWorld: (x, y) => placement.field.toWorld(x, y), originKm: sk.originKm, width: sk.grid.cols * sk.grid.cellSize, height: sk.grid.rows * sk.grid.cellSize, wet, avoid: placement.airports.map((a) =>
  growConvex(a.outline.map((v) => ({ x: (v.x - sk.originKm.x) * 1000, y: (v.y - sk.originKm.y) * 1000 })), 20), // clear of the outline, world m
) });
lap('roads: build');
const bridges = roads.filter((r) => r.bridge);
console.log(`roads: ${roads.length} pieces, ${roads.reduce((n, r) => n + r.points.length / 2, 0)} points, ${bridges.length} over water`);
for (const r of bridges.filter((b) => roadLength(b) > 300).sort((a, b) => roadLength(b) - roadLength(a))) {
  console.log(`  long crossing: ${Math.round(roadLength(r))} m world, ${r.kind}, from ${r.points.slice(0, 2).join(',')} to ${r.points.slice(-2).join(',')}`);
}

// Where each airport ended up, in the game's frame (the base grid's southwest corner is 0, 0), and the ground leveled for it.
const airports = placement.airports.map((a) => {
  const flat = sk.flattened.find((f) => f.id === a.airport.id);
  return {
    id: a.airport.id,
    x: (a.world.x - sk.originKm.x) * 1000,
    y: (a.world.y - sk.originKm.y) * 1000,
    elevationM: flat.elevationM,
    scale: a.scale,
    ground: groundLocalKm(a.airport).map((ring) => ring.map((q) => ({ x: q.x * 1000, y: q.y * 1000 }))),
  };
});
// Buildings (E5.3), placed on the same ground the game will use.
const codeAt = (x, y) => {
  for (const k of layersFine) {
    const i = cellAt(k, sk.originKm.x + x / 1000, sk.originKm.y + y / 1000);
    if (i >= 0) return k.grid.terrain[i];
  }
  return -1;
};
const ground = {
  ...sk.grid,
  patches: built.patches.map((p) => ({ id: p.id, x: Math.round((p.skeleton.originKm.x - sk.originKm.x) * 1000), y: Math.round((p.skeleton.originKm.y - sk.originKm.y) * 1000), grid: p.skeleton.grid })),
};
const groundWorld = (x, y) => groundAt(ground, { altitude: scales.altitude, geoDistance: geo }, x, y);
// A district outline through the same warp as its painted ground, long edges subdivided so they bend with it.
const ringWorld = (d) => {
  const real = [...d.ring, d.ring[0]].map(([lon, lat]) => project(lat, lon));
  const out = [];
  for (let i = 0; i + 1 < real.length; i++) {
    const n = Math.max(1, Math.ceil(Math.hypot(real[i + 1].x - real[i].x, real[i + 1].y - real[i].y) / 0.2));
    for (let s = 0; s < n; s++) {
      const w = placement.field.toWorld(real[i].x + ((real[i + 1].x - real[i].x) * s) / n, real[i].y + ((real[i + 1].y - real[i].y) * s) / n);
      out.push([(w.x - sk.originKm.x) * 1000, (w.y - sk.originKm.y) * 1000]);
    }
  }
  return out;
};
const halfRoad = { major: ROAD_WIDTH_M.major / 2, minor: ROAD_WIDTH_M.minor / 2 };
// Landmarks (E6): only the center goes through the warp.
const landmarks = buildLandmarks(landmarksFile, (lat, lon) => {
  const r = project(lat, lon);
  const w = placement.field.toWorld(r.x, r.y);
  return { x: (w.x - sk.originKm.x) * 1000, y: (w.y - sk.originKm.y) * 1000 };
}, scales.buildingHeight);
lap('landmarks, road lines');
const city = generateBuildings({ blocked: landmarkClear(landmarksFile, landmarks), districts, styles: districtTypes, ringWorld, code: codeAt, ground: groundWorld, roadDistance: createRoadDistance(roads, halfRoad), heightScale: scales.buildingHeight, seed: 20260101 });
lap('city buildings');
// Town houses (E6B) are generated on their own, so editing a town never reshuffles a city.
const townDistricts = towns.map(townArea);
const townRings = new Map(towns.map((t, i) => [townDistricts[i].id, townRing(t, placement.field).map((p) => [(p.x - sk.originKm.x) * 1000, (p.y - sk.originKm.y) * 1000])]));
// Kit pieces first (E6B.2), then houses round them.
const townRoadDistance = createRoadDistance(roads, halfRoad);
const toLocal = (p) => ({ x: (p.x - sk.originKm.x) * 1000, y: (p.y - sk.originKm.y) * 1000 });
const kitPlaced = towns.flatMap((t, i) => placeKit(t, kit, landmarksFile.footprintScale, {
  center: toLocal(townCenter(t, placement.field)),
  ring: townRings.get(townDistricts[i].id),
  open: (x, y) => codeAt(x, y) === districtCode(townDistricts[i]),
  // Water cells are painted as seabed.
  dry: (x, y) => codeAt(x, y) > Terrain.seabed,
  roadDistance: townRoadDistance,
}));
const townPieces = kitLandmarks(kitPlaced, kit, landmarksFile.footprintScale, scales.buildingHeight);
console.log(`town pieces: ${townPieces.length}`);
const village = generateBuildings({ blocked: kitClear(kitPlaced, kit, landmarksFile.footprintScale), districts: townDistricts, styles: districtTypes, ringWorld: (d) => townRings.get(d.id), code: codeAt, ground: groundWorld, roadDistance: townRoadDistance, heightScale: scales.buildingHeight, seed: 20260101 });
lap('towns (kit + houses)');
const buildings = [...city.buildings, ...village.buildings];
console.log(`buildings: ${buildings.length}`);
const townHouses = towns.map((t, i) => {
  const c = townCenter(t, placement.field);
  const houses = village.buildings.filter((b) => inRing(b.x, b.y, townRings.get(townDistricts[i].id))).length;
  console.log(`  town ${t.id}: ${houses} houses at ${Math.round((c.x - sk.originKm.x) * 1000)},${Math.round((c.y - sk.originKm.y) * 1000)}`);
  return { name: `town ${t.id} built`, level: houses > 0 ? 'ok' : 'fail', message: `${houses} houses` };
});
results.push(...townHouses);
// Count and roof cover per housing density. A district's ground is what still has its color and no later district claims, sampled.
{
  const rings = districts.map(ringWorld);
  const owner = (x, y) => rings.findLastIndex((r) => inRing(x, y, r));
  const owners = buildings.map((b) => owner(b.x, b.y));
  const SAMPLE = 20;
  const level = new Map();
  districts.forEach((d, n) => {
    if (d.type !== 'housing') return;
    const sum = level.get(d.density) ?? { count: 0, roofs: 0, ground: 0 };
    level.set(d.density, sum);
    buildings.forEach((b, i) => {
      if (owners[i] !== n) return;
      sum.count++;
      sum.roofs += b.width * b.depth;
    });
    const xs = rings[n].map((p) => p[0]);
    const ys = rings[n].map((p) => p[1]);
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += SAMPLE) {
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += SAMPLE) if (codeAt(x, y) === districtCode(d) && owner(x, y) === n) sum.ground += SAMPLE * SAMPLE;
    }
  });
  for (const [density, s] of [...level].sort((a, b) => a[0] - b[0])) console.log(`  housing density ${density}: ${s.count} buildings, roofs cover ${((100 * s.roofs) / s.ground).toFixed(1)}% of its ground`);
}
for (const c of placement.cities) {
  const x = (c.world.x - sk.originKm.x) * 1000;
  const y = (c.world.y - sk.originKm.y) * 1000;
  const w = c.core.w * 1000;
  const h = c.core.h * 1000;
  const inCore = buildings.filter((b) => Math.abs(b.x - x) <= w / 2 && Math.abs(b.y - y) <= h / 2);
  console.log(`  ${c.city.id} core: ${inCore.length} buildings, roofs cover ${((100 * inCore.reduce((n, b) => n + b.width * b.depth, 0)) / (w * h)).toFixed(1)}% of the core box, tallest ${Math.max(0, ...inCore.map((b) => b.height))} m world`);
}

for (const [i, l] of landmarks.entries()) {
  if (landmarksFile.landmarks[i].overWater) continue;
  results.push({ name: `landmark ${l.id} on land`, level: wet(l.x, l.y) ? 'fail' : 'ok', message: `at ${Math.round(l.x)},${Math.round(l.y)}, ${wet(l.x, l.y) ? 'in water' : 'dry'}` });
}

lap('density report, landmark checks');
mkdirSync(outDir, { recursive: true });
const img = renderTerrain(sk, placement, scales.altitude, roads, buildings);
writeFileSync(join(outDir, `terrain-${tag}.png`), encodePng(img.width, img.height, img.data));
// Crops around DCA at the same pixels per km: the base grid, then the fine patch.
const dca = placement.airports[0].world;
const dcaPatch = built.patches.find((p) => p.id === placement.airports[0].airport.id);
for (const [name, skel] of [['base', sk], ['patch', dcaPatch.skeleton]]) {
  const crop = renderCrop(skel, placement, scales.altitude, dca, 0.9, 400);
  writeFileSync(join(outDir, `crop-dca-${name}-${tag}.png`), encodePng(crop.width, crop.height, crop.data));
}

// DC and DCA together, patches over the base, as the game will show them.
{
  const dc = placement.cities.find((c) => c.city.id === 'dc').world;
  const center = { x: (dc.x + dca.x) / 2, y: (dc.y + dca.y) / 2 };
  const layered = renderLayered([...built.patches.map((p) => p.skeleton), sk], placement, scales.altitude, center, 2.2, 300, roads, sk.originKm, buildings);
  const wide = renderLayered([...built.patches.map((p) => p.skeleton), sk], placement, scales.altitude, center, 5, 100, roads, sk.originKm, buildings);
  writeFileSync(join(outDir, `crop-dc-wide-${tag}.png`), encodePng(wide.width, wide.height, wide.data));
  const phl = placement.airports.find((a) => a.airport.id === 'PHL').world;
  const pc = placement.cities.find((c) => c.city.id === 'phl-city').world;
  const pcenter = { x: (pc.x + phl.x) / 2, y: (pc.y + phl.y) / 2 };
  const phlCrop = renderLayered([...built.patches.map((p) => p.skeleton), sk], placement, scales.altitude, pcenter, 3, 150, roads, sk.originKm, buildings);
  writeFileSync(join(outDir, `crop-phl-${tag}.png`), encodePng(phlCrop.width, phlCrop.height, phlCrop.data));
  const nyc = placement.cities.find((c) => c.city.id === 'ny').world;
  const nyWide = renderLayered([...built.patches.map((p) => p.skeleton), sk], placement, scales.altitude, { x: nyc.x - 2.2, y: nyc.y - 2.2 }, 4.5, 100, roads, sk.originKm, buildings);
  writeFileSync(join(outDir, `crop-ny-${tag}.png`), encodePng(nyWide.width, nyWide.height, nyWide.data));
  const phlWide = renderLayered([...built.patches.map((p) => p.skeleton), sk], placement, scales.altitude, { x: pcenter.x - 1.5, y: pcenter.y - 2 }, 4.5, 100, roads, sk.originKm, buildings);
  writeFileSync(join(outDir, `crop-phl-wide-${tag}.png`), encodePng(phlWide.width, phlWide.height, phlWide.data));
  writeFileSync(join(outDir, `crop-dc-${tag}.png`), encodePng(layered.width, layered.height, layered.data));
}

lap('preview PNGs');
// Every airport must sit dry and level on the ground as built. The game does not check: it never has the whole map.
const whole = { ...ground, airports: [], roads, buildings, landmarks: [...landmarks, ...townPieces] };
try {
  withAirports(whole, midAtlanticAirports({ airports, buildingHeightScale: scales.buildingHeight }));
  results.push({ name: 'airports fit the map', level: 'ok', message: `${airports.length} airports` });
} catch (error) {
  results.push({ name: 'airports fit the map', level: 'fail', message: error.message });
}

lap('airports fit');
const files = splitMap({ index: { scales: { altitude: scales.altitude, geoDistance: geo }, buildingHeightScale: scales.buildingHeight, airports }, grid: whole });
lap('split into region files');
const write = (dir) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes);
};
write(join(outDir, `mid-atlantic-${tag}`));
// The game loads one map: the build at the scales and cell sizes in scales.json, kept in the project.
if (geo === sf.scales.geoDistance && grid.baseCellM === sf.grid.baseCellM && grid.patchCellM === sf.grid.patchCellM) {
  write(join(root, 'public', 'maps', 'mid-atlantic'));
  console.log(`wrote public/maps/mid-atlantic/ (${files.size} files)`);
}
writeFileSync(join(outDir, `guardrails-${tag}.json`), JSON.stringify(results, null, 2) + '\n');
lap('write files');
console.log(`  [time] total: ${((Date.now() - timeStart) / 1000).toFixed(1)} s`);

let bad = 0;
for (const r of results) {
  if (r.level === 'fail') bad++;
  console.log(`  ${r.level.toUpperCase().padEnd(4)} ${r.name}: ${r.message}`);
}
process.exitCode = bad > 0 ? 1 : 0;

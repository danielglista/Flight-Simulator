import { describe, expect, it } from 'vitest';
// The built map, inlined: tests have no file access.
import mapUrl from '../public/maps/mid-atlantic.bin?inline';
import { airportAt, bucketsOf, patchAt, worldHeight, worldWidth } from '../src/sim/world/grid';
import { airportContains, fineSurfaceAt, OFF_AIRPORT } from '../src/sim/world/airport';
import { parseMap } from '../src/sim/world/mapFile';
import { midAtlanticGrid } from '../src/sim/world/midAtlantic';
import { BUCKET_M, createObstacles, landmarksAndStructures, solidTopAt } from '../src/sim/world/obstacles';

const bytes = Uint8Array.from(atob(mapUrl.slice(mapUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const map = parseMap(bytes.buffer);
const grid = midAtlanticGrid(map);
const scale = { altitude: map.altitudeScale, geoDistance: map.geoDistance };
const patches = grid.patches ?? [];
const buildings = grid.buildings ?? [];

// Enough extras, all off the map, that the lists are long enough to be filed by chunk.
const away = Array.from({ length: 20 }, (_, i) => 1e6 + i * 1e4);
const padded = {
  ...grid,
  airports: [...away.map((x) => ({ ...grid.airports[0]!, minX: x, maxX: x + 1000 })), ...grid.airports],
  patches: [...away.map((x) => ({ ...patches[0]!, x })), ...patches],
};

/** Points all over the map, and on and just off every airport's and patch's edges. */
const points: (readonly [number, number])[] = [];
for (let x = 7; x < worldWidth(grid); x += 211) for (let y = 11; y < worldHeight(grid); y += 197) points.push([x, y]);
for (const b of [...grid.airports, ...patches.map((p) => ({ minX: p.x, minY: p.y, maxX: p.x + p.grid.cols * p.grid.cellSize, maxY: p.y + p.grid.rows * p.grid.cellSize }))]) {
  for (const x of [b.minX - 0.01, b.minX, (b.minX + b.maxX) / 2, b.maxX, b.maxX + 0.01]) {
    for (const y of [b.minY - 0.01, b.minY, (b.minY + b.maxY) / 2, b.maxY, b.maxY + 0.01]) points.push([x, y]);
  }
}

describe('spatial lookups on the built map', () => {
  it('finds the same airport and patch as checking them one by one', () => {
    for (const [x, y] of points) {
      const airport = grid.airports.find((a) => airportContains(a, x, y) && !(a.masked && fineSurfaceAt(a, x, y) === OFF_AIRPORT)) ?? null;
      const patch = patches.find((p) => x >= p.x && y >= p.y && x < p.x + p.grid.cols * p.grid.cellSize && y < p.y + p.grid.rows * p.grid.cellSize) ?? null;
      expect(airportAt(padded, x, y)).toBe(airport);
      expect(patchAt(padded, x, y)).toBe(patch);
    }
  });

  it('finds every building in a turned window that checking them all finds, in the same order', () => {
    const filed = bucketsOf(buildings, BUCKET_M, (b) => ({ minX: b.x, minY: b.y, maxX: b.x, maxY: b.y }));
    const origin = { x: 11194, y: 11778 };
    for (const heading of [0, 0.7, Math.PI / 2, Math.PI, 4.4]) {
      for (const [from, to, lo, hi] of [[-900, 2500, -60, 60], [0, 4000, 450, 750], [-500, 500, 0, 0]] as const) {
        const inside = (b: (typeof buildings)[number]): boolean => {
          const along = (b.x - origin.x) * Math.sin(heading) + (b.y - origin.y) * Math.cos(heading);
          const left = -(b.x - origin.x) * Math.cos(heading) + (b.y - origin.y) * Math.sin(heading);
          return along >= from && along <= to && left >= lo && left <= hi;
        };
        expect(filed.within(origin, heading, from, to, lo, hi).filter(inside)).toEqual(buildings.filter(inside));
      }
    }
  });

  it('is hit by every landmark solid where checking them all says so', () => {
    const marks = landmarksAndStructures(grid);
    const hit = createObstacles({ ...grid, buildings: [] }, scale);
    for (const m of marks) {
      // Over and just around each solid's middle.
      for (const s of m.solids) {
        for (const [dx, dy] of [[0, 0], [s.width / 2, 0], [0, -s.depth / 2], [BUCKET_M, BUCKET_M]] as const) {
          const [x, y] = [s.x + dx, s.y + dy];
          const solid = marks.some((l) => l.solids.some((o) => solidTopAt(o, x, y) === solidTopAt(o, x, y)));
          expect(!Number.isNaN(hit(x, y)), `${m.id} ${x},${y}`).toBe(solid);
        }
      }
    }
  });
});

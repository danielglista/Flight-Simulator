# Scaling ideas (toward a whole-USA map)

Ideas from the performance investigation of 2026-11-28, kept for later. Not plans: each becomes a step with its own plan when its time comes. The first fix (spatial lookups) is [S1_PLAN.md](S1_PLAN.md). All numbers are provisional, measured on one machine.

## Where we stand

- Today: 15.6 x 15.1 km world, 17.5k buildings, 26 landmarks, 3 airports, 5 patches. 3.7 MB map file, about 4.8 s from fetch to cover gone.
- Draw time (median / p95): about 9 / 10 ms on DCA final, 15.7 / 21.5 ms at max top-view zoom-out. The side view is 6 to 9 ms in every case. At 60 Hz the budget is 16.7 ms, so new layers must be baked, not drawn live.
- At 1:25 the lower 48 are about 180 x 116 km world, about 89 times today's area. Base grid at 20 m: about 52M cells, about 210 MB.
- What is on screen is already bounded by the viewport. What breaks is whatever grows with the whole map: per-frame scans, startup warm-up, memory.

## Ideas

1. **Chunked world loading.** One binary file per region (terrain, buildings, roads, landmarks as typed arrays, no JSON) plus a small index. Keep a ring of chunks loaded around the plane (about 25 km world covers max zoom-out), evict least recently used. For replays to stay exact, the sim must never read data that depends on load timing: load ahead, and pause if the plane reaches a chunk that is not in yet. Tests keep using small maps.
2. **Whole-country overview layer.** A coarse terrain grid always loaded (start with 320 m cells, about 1 MB) for zoomed-out views and the far side-view layers.
3. **Bounded caches and local warm-up.** Terrain chunk canvases and the zoomed-out city tiles are kept forever, and `warm()` builds the whole map (about 810 chunks, about 14 s and about 570 MB at USA size). Warm near the start only; bake the rest within the per-frame budget the city layer already uses (`BUILDING_BAKE_MS`); drop pixel data once a canvas is made.
4. **Typed building storage.** Buildings as struct-of-arrays typed arrays rather than JSON arrays turned into objects: about 14 bytes per building instead of 100+.
5. **Level of detail by zoom and distance.** Extend what exists (three terrain tiers, building zoom levels, parallax haze): zoomed out, keep only large or tall buildings; far side-view layers get simplified skylines and are sampled at every 2nd to 4th column.
6. **Cheaper side-view slices.** `sliceAlong` calls `heightAt`, `groundAt` and `waterLevelAt` separately, and `heightAt` calls the other two again: one combined pass roughly halves the lookups.
7. **Trees generated, not stored.** Seeded from forest cells, baked into terrain chunks at close zoom, and generated along the slice in the side view, so cost follows screen size, not tree count. Decorative (not solid) to start with.
8. **More detailed ordinary buildings.** Detail goes into baked tiles at close zoom only; the stored record stays small (a style index picks the drawing).
9. **Weather.**
   - Wind: a sim force, cheap.
   - Clouds: baked tiles, as now; more cloud types are more tiles, not more per-frame drawing.
   - Storms (reach goal): a coarse grid over the whole country (start with 2 km world cells, about 5,000 cells) stepped at about 1 Hz inside `sim/` with seeded randomness. The danger is fine resolution or drawing cloud shapes live each frame.
10. **Web Worker.** Decode chunks and bake tiles off the main thread (OffscreenCanvas), so streaming causes no frame hitches.
11. **Top view at max zoom-out.** It costs about 6 ms now; profile it (landmarks drawn live, roads) before adding layers that show there.
12. **A scaling check in the repo.** The investigation's benchmark (parse, slices, lookups with synthetic USA-size loads), kept under `tools/` and rerun after each scaling step.

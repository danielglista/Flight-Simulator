# S1: Spatial lookups

## Goal

Make terrain, obstacle and side-view lookups cost what is near the point asked about, not what is on the whole map. Today every height lookup checks every airport and patch, and the side view checks every building and landmark several times a frame. S1 removes those whole-map scans before the map grows, with no visible change.

## In / Out

**In**
- A per-chunk list of the airports and patches that overlap each chunk, used by `airportAt` and `patchAt`.
- The side view's `inBand` (buildings) reads only the buckets the slice window crosses, not every building.
- The side view's landmark `near` filter does the same.
- `obstacleAt` finds landmarks through buckets instead of checking them one by one.
- A test that the new lookups give the same answers as the one-by-one scans on the real map.
- The investigation's benchmark, kept under `tools/` as the scaling check.

**Out**
- Chunked loading, freeing cached images, level of detail, trees, weather, Web Workers (`SCALING_IDEAS.md`).
- Combining the repeated lookups in `sliceAlong` (`SCALING_IDEAS.md`, idea 6).
- Any change to the map file format.

## Starting values

- Airport and patch lists: one per terrain chunk (`CHUNK_CELLS`, 5.12 km world).
- Building and landmark buckets: start at 100 m, as `BUCKET_M` in `obstacles.ts`; reuse it if it fits.
- Benchmark targets, on a synthetic USA load (800 airports and patches, 1M buildings, 2,600 landmarks):
  - side-view terrain within 1.5x of today's 10.5 ms;
  - 1,000 `heightAt` calls under 1 ms;
  - side-view building scan under 2 ms;
  - 1,000 `obstacleAt` calls under 1 ms.

## Open questions

- Should the side view share one bucket index with `obstacles.ts` (one index, slightly more coupling) or build its own?

## Done when

- The benchmark meets the targets above.
- On the real map, the side view and top view look as before, checked by eye on DCA final and over Philadelphia.
- Draw time in the debug panel is no worse than today (about 9 ms median on DCA final).
- `npm run typecheck` and `npm test` pass.

## Results

- Built. One helper, `bucketsOf` (`sim/world/grid.ts`); each user builds its own index (the side view files buildings by their middles, `obstacles.ts` by their reach). Airport or patch lists of 8 or fewer are walked, not indexed: indexing today's 3 and 5 slowed side-view terrain by about half.
- Benchmark (median of 5 runs, USA load): terrain 12 ms, 1,000 `heightAt` 0.6 ms, 1,000 `obstacleAt` 0.6 ms, building lookup 0.5 ms (1.2 ms at widest zoom), all within the targets. Single runs on a busy machine vary by 2x or more and can miss them.
- On the real map, side-view building and landmark canvas calls, heights and obstacle hits are identical to before.
- Owed: draw time in the debug panel (the browser pane was hidden, so its timing meant nothing), and your own look.

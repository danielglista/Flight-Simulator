# S3: cache the warp inverse in the map build

## Goal

A map edit that doesn't touch the warp (roads, buildings, landmarks, districts, water, towns) should rebuild in about 30 s instead of about 70 s. To get there, the build keeps each grid's real cell positions (`rx` and `ry`, the slow `field.toReal` pass, about 85% of the terrain stage) between runs and reuses them when the warp inputs haven't changed. The map output must stay byte-identical to a build with no cache.

## In

- In `buildSkeleton` (`tools/map/skeleton.ts`), stage 0 reads or writes a cache file for each grid (the base grid and each patch).
- Cache files live in `tools/out/cache/`, one per grid. That folder is already ignored with the rest of `tools/out/`, so nothing new is committed.
- The cache key is a hash of:
  - `scales.json`
  - `places.json`
  - `sf.box` and `sf.warp`
  - the source of `warp.ts`, `stamp.ts` and `place.ts`
  - the grid's own window and cell size
  - the geo-distance argument
- A `--no-cache` flag on `build-map.mjs` skips the cache. A missing or mismatched file means a plain recompute.
- The `[time]` laps stay, and they show a cache hit or miss for each grid.

## Out

- Splitting the build per region, or an incremental build.
- Caching later stages (roads fitting, buildings, density report), about 25 s together. A later step if it still hurts.
- Speeding up the solver itself. A cheaper inverse (a lookup grid with interpolation) would change the output, so it needs its own plan.
- Any change to the game, to `public/maps/`, or to `docs/` beyond one line in `CURRENT.md`.

## Starting values

- Hash: SHA-256 of the file contents plus a few numbers, first 16 hex characters in the file name.
- Format: raw Float64 arrays, `rx` then `ry`, with the key in a small header.
- Size: about 30 MB for the base grid, about 10 MB for all patches. Old keys are deleted when a new one is written for the same grid.

## Open questions

- Is hashing source files too strict? Any edit to `warp.ts`, even a comment, invalidates the cache. Accepted: a stale cache is worse than a slow build.
- Float64 or Float32? Float32 halves the size but could shift cell positions slightly and break the byte-identical check. Start with Float64.

## Done when

- A cached build writes `public/maps/` byte-identical to an uncached one (checked by hashing every output file).
- Editing `roads.json` and rebuilding takes about 30 s, with all 10 grids reported as cache hits.
- Editing `places.json` or `scales.json` misses the cache and recomputes.
- A test covers the cache key (same inputs give the same key, a changed input gives a different one); typecheck and tests pass.
- `CURRENT.md` gets one line about the cache and `--no-cache`.

Results (2026-12-02): output byte-identical with and without cache (hash of all `public/maps/` files). Terrain stage 68 s uncached, 8.8 s with all 10 grids hit; whole build 111 s to 58 s on this run (slower machine than the earlier 70 s measurement). Cache key hashing is in `tools/cache.mjs`; the grid slot is `tools/map/cache.ts`. A `places.json` or `scales.json` edit misses by key, not exercised in a full build.

Measured before the step (2026-12-02): full build about 70 s; terrain grids 40 to 73 s, of which `field.toReal` is about 85%; base grid about 38 to 43 s, nine patches about 23 to 25 s together.

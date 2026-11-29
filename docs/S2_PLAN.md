# S2: Chunked world loading

## Goal

Load the world in square regions around the plane, so startup time and memory stop growing with map size. Today's map should look and fly as before.

## In / Out

**In**
- **S2.1, split the file:** `build-map` writes a small index plus one file per region. The game loads them all.
  - The index holds the grid size, scales, airports and the region list.
  - A region holds terrain, buildings, roads and landmarks. Each object belongs to the region holding its center. Patches are their own files, loaded with any region they touch.
  - Terrain and obstacle lookups read through regions, with no seams at borders.
  - The airport dry-and-level check moves from game load to the map build and tests.
- **S2.2, stream:** keep a ring of regions around the plane and drop far ones, with their obstacle buckets, terrain canvases and building tiles.
  - Warm-up covers only the starting ring.
  - The sim pauses behind the loading cover if a region it needs is missing (start, restart, click to place).
  - A debug setting shrinks the ring, so loading and dropping can be tested on today's small map.
  - Free look beyond the ring shows flat sea; the camera loads nothing.

**Out**
- Country overview layer (idea 2), typed building storage in memory (4), level of detail (5), Web Workers (10).
- Building a bigger map, or making `build-map` work region by region.
- Streaming the test island.

## Starting values

All provisional.
- Region: one terrain chunk (5.12 km world).
- Load 2 regions out from the plane (5 x 5), drop beyond 3.
- The sim requires the 3 x 3 around the plane.
- Format: binary terrain and buildings; roads and landmarks stay JSON. This departs from idea 1's "no JSON", because landmarks are nested and few per region.
- Side-view terrain and 1,000 `heightAt` calls: within 1.2x of today.

## Open questions

None for now.

## Results

- Built as planned. Heights, surfaces and obstacle hits matched the single-file map at 615k points, and terrain colors in all 12 chunks.
- Shrunk-ring flight (frames driven by script in a hidden pane): regions loaded and dropped, no cover, frame times like a flight without streaming.
- `heightAt` is about as before. Side-view terrain is about 1.2x to 1.3x, so not reliably within the target; timings were noisy.
- A hand flight and look is still owed.

## Done when

- Heights, obstacle hits and surfaces match the single-file map, including across region borders.
- A replayed flight is identical with slow and instant loading.
- With the shrunk ring, a flight across the map loads and drops regions with no visible hitch, and the cached canvas count stays bounded.
- Both views look as before on DCA final and over Philadelphia.
- `npm run typecheck` and `npm test` pass.

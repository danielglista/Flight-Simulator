import { describe, expect, it } from 'vitest';
import { createStream } from '../src/app/stream';
import { createRegionWorld } from '../src/sim/world/regions';
import { index, mapBytes } from './builtMap';

function make() {
  const world = createRegionWorld(index, []);
  const stream = createStream(world, index, (file) => Promise.resolve(mapBytes(file)), (e) => {
    throw e;
  });
  const loaded = (): string[] => (world.grid.store?.parts ?? []).map((p) => p.id!);
  return { world, stream, loaded };
}
/** Lets the files asked for arrive. */
const arrive = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

describe('streaming the built map (S2)', () => {
  it('waits until the regions round the plane are in', async () => {
    const { world, stream } = make();
    expect(stream.need(100, 100)).toBe(false);
    await arrive();
    expect(stream.need(100, 100)).toBe(true);
    expect(world.has(1, 1)).toBe(true);
    expect(world.has(3, 0)).toBe(false);
  });

  it('loads and drops with the small ring on a flight across the map, never making the sim wait', async () => {
    const { world, stream, loaded } = make();
    stream.small = true;
    const size = world.size;
    // Along the south row, so the rows in reach stay fewer than the map has.
    await stream.settle(0.5 * size, 0.5 * size);
    let most = 0;
    const seen = new Set<string>();
    // A frame every 40 m of flight, far more than a step covers.
    for (let x = 0.5 * size; x < 3 * size; x += 40) {
      expect(stream.need(x, 0.5 * size), `at ${x}`).toBe(true);
      await arrive();
      for (const id of loaded()) seen.add(id);
      most = Math.max(most, loaded().length);
    }
    expect(new Set([...seen].map((id) => id.split(',')[0])).size).toBe(4);
    expect(most).toBeLessThan(index.regions.length);
    expect(loaded().filter((id) => id.startsWith('0,'))).toEqual([]);
    // A patch goes with the last region it touches.
    expect(world.grid.patches?.map((p) => p.id)).not.toContain('DCA');
  });
});

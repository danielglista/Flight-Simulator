import { describe, expect, it } from 'vitest';
import { cacheKey } from '../tools/cache.mjs';
import { gridKey } from '../tools/map/cache';

describe('map cache key', () => {
  it('is the same for the same inputs and differs when any input changes', () => {
    const k = gridKey(1, 2, 30, 40, 20);
    expect(gridKey(1, 2, 30, 40, 20)).toBe(k);
    for (const other of [gridKey(1.5, 2, 30, 40, 20), gridKey(1, 2, 30, 40, 10), gridKey(1, 2, 31, 40, 20)]) expect(other).not.toBe(k);
    const h = cacheKey(['salt', k]);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(cacheKey(['salt', k])).toBe(h);
    expect(cacheKey(['salt2', k])).not.toBe(h);
    expect(cacheKey(['a', 'b'])).not.toBe(cacheKey(['ab']));
  });
});

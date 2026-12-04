import type { CellCache } from './map/cache';

export function cacheKey(parts: readonly (string | number | Uint8Array)[]): string;
export function cellStore(dir: string, salt: string): (name: string) => CellCache;

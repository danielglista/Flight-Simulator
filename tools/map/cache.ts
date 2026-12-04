/**
 * One grid's slot in the cell-position cache (the slow warp inverse). The store behind it (files, hashing)
 * lives in build-map.mjs; it combines the key below with everything else the warp depends on.
 */
export interface CellCache {
  /** The cached `rx` and `ry`, or null on a missing or mismatched entry. */
  read(key: string, count: number): { readonly rx: Float64Array; readonly ry: Float64Array } | null;
  /** Keep them, replacing any older entry of this grid. */
  write(key: string, rx: Float64Array, ry: Float64Array): void;
  /** Set by the build: whether the last read hit. */
  hit?: boolean;
}

/** What identifies a grid's cell positions: its window and cell size. */
export function gridKey(left: number, bottom: number, cols: number, rows: number, cellM: number): string {
  return [left, bottom, cols, rows, cellM].join(',');
}

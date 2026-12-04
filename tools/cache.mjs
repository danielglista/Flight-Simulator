// The cell-position cache store for build-map.mjs: one file per grid in `dir`, named `<grid>.<key>.bin`,
// holding raw Float64 `rx` then `ry`. The key hashes `salt` (everything the warp depends on) with the grid's own key.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** First 16 hex characters of SHA-256 over the parts (strings, numbers or bytes). */
export function cacheKey(parts) {
  const h = createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' || p instanceof Uint8Array ? p : String(p)).update('\0');
  return h.digest('hex').slice(0, 16);
}

/** A `CellCache` factory: `store(name)` is the slot of one grid. */
export function cellStore(dir, salt) {
  return (name) => {
    const file = (gridKey) => join(dir, `${name}.${cacheKey([salt, gridKey])}.bin`);
    return {
      read(gridKey, count) {
        const f = file(gridKey);
        if (!existsSync(f)) return null;
        const buf = readFileSync(f);
        if (buf.length !== count * 16) return null;
        const all = new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
        return { rx: all.subarray(0, count), ry: all.subarray(count) };
      },
      write(gridKey, rx, ry) {
        mkdirSync(dir, { recursive: true });
        for (const f of readdirSync(dir)) if (f.startsWith(`${name}.`) && f.endsWith('.bin')) rmSync(join(dir, f));
        const all = new Float64Array(rx.length + ry.length);
        all.set(rx);
        all.set(ry, rx.length);
        writeFileSync(file(gridKey), new Uint8Array(all.buffer));
      },
    };
  };
}

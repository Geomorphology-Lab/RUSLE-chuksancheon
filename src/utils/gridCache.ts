import type { Grid } from './raster';

interface Entry { promise: Promise<Grid>; controller: AbortController; waiting: number; pinned: boolean; bytes: number }

/** Phones get a smaller budget. deviceMemory is only reported by some browsers. */
const budget = () => ((typeof navigator !== 'undefined' && ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) < 4 ? 48 : 128) * 2 ** 20);

/**
 * Least-recently-used cache of decoded grids. Requests for the same grid share one download, and a
 * download is cancelled when nobody waits for it any more.
 */
export class GridCache {
  private entries = new Map<string, Entry>();
  private used = 0;
  constructor(readonly limit = budget()) {}

  get size() { return this.entries.size; }
  get bytes() { return this.used; }
  has(key: string) { return this.entries.has(key); }

  get(key: string, make: (signal: AbortSignal) => Promise<Grid>, signal?: AbortSignal): Promise<Grid> {
    if (signal?.aborted) return Promise.reject(signal.reason as Error);
    let e = this.entries.get(key);
    if (e) { this.entries.delete(key); this.entries.set(key, e); } else {
      const controller = new AbortController(), entry: Entry = { controller, waiting: 0, pinned: false, bytes: 0, promise: make(controller.signal) };
      e = entry;
      this.entries.set(key, entry);
      entry.promise.then((g) => { if (this.entries.get(key) === entry) { entry.bytes = g.byteLength; this.used += g.byteLength; this.evict(); } }, () => { if (this.entries.get(key) === entry) this.entries.delete(key); });
    }
    const entry = e;
    if (!signal) entry.pinned = true;
    else if (!entry.bytes) {
      entry.waiting++;
      signal.addEventListener('abort', () => {
        if (--entry.waiting > 0 || entry.pinned || entry.bytes) return;
        if (this.entries.get(key) === entry) this.entries.delete(key);
        entry.controller.abort();
      }, { once: true });
    }
    return entry.promise;
  }

  /** Drops the finished grids whose key matches. */
  release(match: (key: string) => boolean): void {
    for (const [k, e] of this.entries) if (e.bytes && match(k)) this.drop(k, e);
  }

  private drop(k: string, e: Entry) { this.entries.delete(k); this.used -= e.bytes; }
  private evict() {
    for (const [k, e] of this.entries) { if (this.used <= this.limit || this.entries.size < 2) return; if (e.bytes) this.drop(k, e); }
  }
}

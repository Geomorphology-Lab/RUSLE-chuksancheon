import type { Grid } from '@/utils/raster';
import type { Job, Result } from './raster.worker';
import type { ValueSpec } from './types';
import type { SourceGrid } from './values';

const waiting = new Map<number, { ok: (g: Grid) => void; fail: (e: Error) => void }>();
let workers: Worker[] | null = null, next = 0;

function pool(): Worker[] {
  return (workers ??= Array.from({ length: Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }, () => {
    const w = new Worker(new URL('./raster.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<Result>) => { const p = waiting.get(data.id); waiting.delete(data.id); if ('error' in data) p?.fail(new Error(data.error)); else p?.ok(data.data); };
    w.onerror = (e) => { for (const p of waiting.values()) p.fail(new Error(e.message || 'The raster worker stopped')); waiting.clear(); };
    return w;
  }));
}

/** Decodes a GeoTIFF outside the main thread, so the map stays responsive. */
export async function decode(buf: ArrayBuffer, spec: ValueSpec, target: SourceGrid): Promise<Grid> {
  if (typeof Worker === 'undefined') return (await import('./values')).decodeValues(buf, spec, target);
  const id = next++, w = pool()[id % pool().length], grid = { transform: target.transform, width: target.width, height: target.height };
  return new Promise((ok, fail) => { waiting.set(id, { ok, fail }); w.postMessage({ id, buf, spec, target: grid } satisfies Job, [buf]); });
}

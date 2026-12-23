import type { ValueSpec } from './types';
import { decodeValues, type SourceGrid } from './values';

export interface Job { id: number; buf: ArrayBuffer; spec: ValueSpec; target: SourceGrid }
export type Result = { id: number; data: Float32Array } | { id: number; error: string };
const port = self as unknown as { onmessage: (e: MessageEvent<Job>) => void; postMessage: (r: Result, transfer?: Transferable[]) => void };

port.onmessage = ({ data: { id, buf, spec, target } }) => {
  decodeValues(buf, spec, target).then((data) => port.postMessage({ id, data }, [data.buffer]), (e: unknown) => port.postMessage({ id, error: e instanceof Error ? e.message : String(e) }));
};

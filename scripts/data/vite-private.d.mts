import type { Plugin } from 'vite';
export function isLocalRequest(address: string | undefined, host: string | undefined): boolean;
export function privateData(): Plugin;
export function noPrivateInDist(): Plugin;

import type { Server } from 'node:http';
export const MIN_LENGTH: number;
export function hashPassword(password: string): Promise<{ salt: string; hash: string }>;
export function networks(extra?: string[]): (address: string | undefined) => boolean;
export function ownHost(header: string | undefined, names?: string[]): boolean;
export function labServer(o: { site: string; auth: { salt: string; hash: string }; allow?: string[]; names?: string[]; onRefuse?: (address: string | undefined, host: string | undefined) => void; tls?: { cert: Buffer; key: Buffer } }): Server;

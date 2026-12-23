export const W: number, H: number, T: number[], SCENES: [string, number][], EARLY: [string, number][];
export const VERSIONS: { id: string; label: string; model_role: string; alpha: number; beta: number; c_floor: number; c_max: number; note: string; match: string[] }[];
export const STUDY: import('../../src/types/data').StudyConfig;
type Files = Record<string, string | Buffer>;
export function makePackage(out: string, mutate?: (files: Files) => void, version?: string): Promise<Files>;
export function declareMethods(files: Files, roles: Record<string, string>): void;

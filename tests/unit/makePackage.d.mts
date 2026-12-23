export const W: number, H: number, T: number[], DATES: string[];
export function makePackage(out: string, mutate?: (files: Record<string, string | Buffer>) => void): Promise<Record<string, string | Buffer>>;

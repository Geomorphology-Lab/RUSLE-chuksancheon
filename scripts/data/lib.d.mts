export function sensitive(node: unknown, at?: string): string[];
export function studyParameters(node: unknown, pub: { methodParameters?: boolean; fixedR?: boolean }): string[];
export function studyConfig(): string;
export function findPrivateFiles(dist: string, dirs?: string[], publication?: { productionApproved: boolean; publishVariables: string[]; numericValues: boolean }): string[];
export function privateDir(): string;

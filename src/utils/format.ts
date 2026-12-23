export const NONE = '–';
const nf = new Map<string, Intl.NumberFormat>();

/** Fixed decimals, thousands separators and a true minus sign, so columns align. */
export function num(v: number | null | undefined, digits = 2, signed = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return NONE;
  const key = `${digits}${signed}`;
  let f = nf.get(key);
  if (!f) nf.set(key, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: signed ? 'exceptZero' : 'negative' })));
  return f.format(v).replace('-', '−');
}

export const DAY = 86400000;
export const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((day(b) - day(a)) / DAY);

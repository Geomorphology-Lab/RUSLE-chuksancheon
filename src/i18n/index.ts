import { useCallback } from 'react';
import { useApp } from '@/hooks/store';
import type { Text } from '@/types/data';

/** Strings sit next to the markup that shows them: tx('English', '한국어') or tx({ en, ko }). */
export type Tx = { (en: string, ko: string): string; (text: Text): string };

export function useTx(): Tx {
  const lang = useApp((s) => s.lang);
  return useCallback((a: string | Text, ko?: string) => (typeof a === 'string' ? (lang === 'ko' ? ko! : a) : a[lang]), [lang]) as Tx;
}

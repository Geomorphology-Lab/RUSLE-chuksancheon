type Cell = string | number | null | undefined;

/** RFC 4180 CSV with a leading comment block. NoData is an empty cell, never 0. */
export function toCsv(header: string[], rows: Cell[][], comments: string[] = []): string {
  const esc = (v: Cell) => {
    if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
    let s = String(v);
    // Text starting with a formula character would run when opened in a spreadsheet.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [...comments.map((c) => `# ${c.replaceAll('\n', ' ')}`), header.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n') + '\r\n';
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function saveCsv(name: string, header: string[], rows: Cell[][], comments: string[] = []): void {
  // The BOM lets Excel detect UTF-8 for Korean text and unit symbols.
  saveBlob(new Blob(['\uFEFF', toCsv(header, rows, comments)], { type: 'text/csv;charset=utf-8' }), name);
}

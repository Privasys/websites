// CSV for spreadsheet downloads (the billing ledger export).

/** A cell a spreadsheet could read as a formula: a leading tab or carriage
 *  return, or =, +, -, @ after any leading spaces (some apps trim first). */
const FORMULA_START = /^[\t\r]|^\s*[=+\-@]/;

/** One CSV cell: always quoted; a text cell that could start a formula is
 *  prefixed with ' so it stays text. Numbers stay numbers, unprefixed. */
export function csvCell(v: string | number): string {
    const s = String(v);
    const safe = typeof v === 'string' && FORMULA_START.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
}

/** Rows to CSV text, CRLF line ends as RFC 4180 asks. */
export function csvText(rows: Array<Array<string | number>>): string {
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

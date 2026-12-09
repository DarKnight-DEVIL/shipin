/**
 * CSV export for admin tables.
 *
 * Two rules matter here:
 *
 * 1. Escaping: any field containing a quote, comma or newline is quoted and
 *    embedded quotes are doubled, so a customer email cannot break the row
 *    structure.
 * 2. Formula injection (OWASP): spreadsheet applications execute cells that
 *    start with `=`, `+`, `-` or `@` (DDE links, in older Excel a leading tab
 *    or CR too). Every value starting with one of those gets a leading `'`,
 *    the standard mitigation, so a hostile email like `=HYPERLINK(...)` is
 *    displayed as text instead of being executed when an operator opens the
 *    export.
 */

const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"] as const;

export function csvField(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const guarded = FORMULA_PREFIXES.some((prefix) => raw.startsWith(prefix))
    ? `'${raw}`
    : raw;

  if (/[",\n\r]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

export function toCsv(
  headers: readonly string[],
  rows: readonly unknown[][]
): string {
  const lines = [
    headers.map((header) => csvField(header)).join(","),
    ...rows.map((row) => row.map((cell) => csvField(cell)).join(",")),
  ];
  // A leading BOM keeps Excel reading the file as UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Trigger a client-side download. No-op outside a browser. */
export function downloadCsv(fileName: string, csv: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Encode an untrusted value as a CSV text cell for spreadsheet exports.
 * CSV quotes alone do not prevent formula evaluation. An apostrophe marks
 * leading formula/control characters as literal spreadsheet text; no input,
 * database value or administrative amount is changed by this export helper.
 */
export function csvCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  const literal = /^(?:[\u0000-\u0020\u00a0\uFEFF]*[=+\-@]|[\t\r\n])/u.test(text)
    ? "'" + text
    : text;
  return '"' + literal.replaceAll('"', '""') + '"';
}

export function csvRecord(values: readonly unknown[]): string {
  return values.map(csvCell).join(",");
}

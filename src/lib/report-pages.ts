type Page<T> = {
  error: unknown;
  data: T[] | null;
  count?: number | null;
};

/**
 * PostgREST caps responses, including the queries behind totals. Order by a
 * unique key within the caller's scope and reject inconsistent pages rather
 * than presenting an incomplete result as a verified total.
 */
export async function readReportPages<T extends { id: string }>(
  read: (from: number, to: number) => PromiseLike<Page<T>>,
): Promise<T[]> {
  const size = 500;
  const rows: T[] = [];
  const ids = new Set<string>();
  let total: number | null = null;
  while (true) {
    const { error, data, count } = await read(rows.length, rows.length + size - 1);
    if (error || !Array.isArray(data)) throw Error("REPORT_READ_FAILED");
    if (count != null) {
      if (!Number.isSafeInteger(count) || count < 0 || (total !== null && total !== count))
        throw Error("REPORT_CHANGED");
      total = count;
    }
    for (const row of data) {
      if (!row?.id || ids.has(row.id)) throw Error("REPORT_INCONSISTENT");
      ids.add(row.id);
      rows.push(row);
    }
    if (total !== null) {
      if (rows.length === total) return rows;
      if (rows.length > total || !data.length) throw Error("REPORT_INCOMPLETE");
    } else if (data.length < size) return rows;
  }
}

/** Roll the current stock back over movements after the report's cutoff. */
export function stockAtCutoff(
  products: { id: string; stock: number }[],
  later: { product_id: string; delta: number }[],
) {
  const milli = new Map(products.map((p) => [p.id, Math.round(p.stock * 1000)]));
  for (const move of later) {
    const before = milli.get(move.product_id);
    if (before === undefined) throw Error("REPORT_UNKNOWN_PRODUCT");
    const balance = before - Math.round(move.delta * 1000);
    if (!Number.isSafeInteger(balance)) throw Error("REPORT_INVALID_STOCK");
    milli.set(move.product_id, balance);
  }
  return new Map([...milli].map(([key, v]) => [key, v / 1000]));
}

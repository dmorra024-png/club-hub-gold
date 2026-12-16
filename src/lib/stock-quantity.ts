/** Inventory is numeric(12,3) in PostgreSQL, including merma. Money stays in cents. */
export function validStockQuantity(value: number, unit: "gr" | "unit" = "gr") {
  return (
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 99_999_999.999 &&
    (unit === "unit" ? Number.isInteger(value) : Math.round(value * 1000) / 1000 === value)
  );
}

export function formatStockQuantity(value: number) {
  return Number.isFinite(value) ? value.toFixed(3).replace(/(\.\d{2})0$/, "$1") : "—";
}

/** Never round a movement with excess precision. Use integer thousandths for the sum. */
export function stockAfterMovement(before: number, delta: number) {
  if (!validStockQuantity(before) || !validStockQuantity(Math.abs(delta))) return NaN;
  return (Math.round(before * 1000) + Math.round(delta * 1000)) / 1000;
}

/** PostgREST returns numeric values as numbers or decimal strings. Null is not a zero balance. */
export function confirmedStock(value: unknown, expected: number) {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+(?:\.\d{1,3})?$/.test(value))
  )
    return false;
  return validStockQuantity(expected) && Number(value) === expected;
}

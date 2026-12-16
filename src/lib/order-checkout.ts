/** Parse the entire field. Decimal commas are valid, suffixes and exponent notation are not. */
export function checkoutDecimal(value: string, digits: 2 | 3) {
  const clean = value.trim().replace(",", ".");
  if (!/^\d{1,8}(?:\.\d{1,3})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  if (fraction.length > digits) return null;
  return Number(whole + fraction.padEnd(digits, "0"));
}

/** Convert the entered amount into a measured weight in thousandths. */
export function checkoutWeight(cents: number, price: number) {
  if (
    !Number.isSafeInteger(cents) ||
    !Number.isSafeInteger(price) ||
    price <= 0 ||
    cents <= 0 ||
    cents > 2147483647
  )
    return null;
  const milli = Math.round((cents * 1000) / price);
  return milli > 0 && milli <= 100000000 ? milli / 1000 : null;
}

/** Calculate in integer cents and thousandths to mirror Postgres numeric rounding. */
export function checkoutCents(weight: number, price: number) {
  const milli = Math.round(weight * 1000);
  const extended = milli * price;
  if (!Number.isSafeInteger(extended) || price <= 0 || milli <= 0 || milli > 100000000) return null;
  const cents = Math.round(extended / 1000);
  return cents > 0 && cents <= 2147483647 ? cents : null;
}

/** A charge is acknowledged only by the UUID returned after the transaction commits. */
export function checkoutReceipt(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

export function checkoutRejection(code: string | undefined, message: string | undefined) {
  if (!code || !/^(?:22|23|40|42|P0001)/.test(code)) return null;
  if (code === "42501") return "No tienes autorización para este pedido.";
  if (code === "23505") return "Esta operación ya se registró. Consulta el historial.";
  if (/PRICE_MISMATCH/.test(message ?? "")) return "El precio cambió. Actualiza el carrito.";
  if (/Stock insuficiente/.test(message ?? "")) return "Stock insuficiente en el dispensario.";
  if (/MERMA/.test(message ?? "")) return "Comprueba la merma permitida por el club.";
  if (/mayoría de edad|inscripción/.test(message ?? ""))
    return "Verifica los documentos, la edad y la vigencia del socio.";
  return "Pedido rechazado. Comprueba los datos y vuelve a intentarlo.";
}

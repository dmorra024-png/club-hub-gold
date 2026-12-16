import type { OrderRejection, OrderResult } from "./order-draft.ts";
const errors: Record<OrderRejection["reason"], string[]> = {
  permission: ["Permesso mancante", "Sin permiso", "Permission required"],
  member_required: ["Scegli un socio", "Elige un socio", "Choose a member"],
  member_not_found: ["Socio non trovato", "Socio no encontrado", "Member not found"],
  member_ambiguous: ["Più soci trovati", "Hay varios socios", "Several members match"],
  wrong_member: [
    "La bozza è di un altro socio",
    "El borrador es de otro socio",
    "Draft belongs to another member",
  ],
  unavailable: ["Servizio non disponibile", "Servicio no disponible", "Service unavailable"],
  draft_busy: ["Controlla la bozza aperta", "Revisa el borrador abierto", "Review the open draft"],
  ambiguous: ["Quale articolo?", "¿Qué artículo?", "Which item?"],
  not_found: ["Articolo non trovato", "Artículo no encontrado", "Item not found"],
  quantity: ["Verifica la quantità", "Revisa la cantidad", "Check the quantity"],
  stock: ["Disponibilità insufficiente", "Stock insuficiente", "Insufficient stock"],
  not_in_cart: ["Articolo assente dalla bozza", "No está en el borrador", "Item not in draft"],
  manual_review: ["Controlla il carrello", "Revisa el carrito", "Review cart"],
  unverified: ["Bozza da verificare", "Borrador sin verificar", "Draft unverified"],
  stale: ["Operazione interrotta", "Acción interrumpida", "Action interrupted"],
};
export function orderNotice(result: OrderResult, lang: "it" | "es" | "en") {
  const i = { it: 0, es: 1, en: 2 }[lang];
  if (!result.ok) return errors[result.reason][i];
  if (result.status === "cleared") return ["Bozza svuotata", "Borrador vacío", "Draft cleared"][i];
  const amount = new Intl.NumberFormat(lang, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(result.total_cents / 100);
  return (
    ["Bozza", "Borrador", "Draft"][i] +
    " · " +
    amount +
    " " +
    (result.unit === "EUR" ? "€" : ["crediti", "créditos", "credits"][i])
  );
}

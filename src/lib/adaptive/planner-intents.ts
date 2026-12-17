import type { VoiceDestination } from "../voice/destinations.ts";
import { voiceNavigationShortcut } from "../voice/navigation-shortcuts.ts";
import { dictatedAmount, ambiguousQuantity } from "../gervis-snoop/dictated-values.ts";
import { orderArgs } from "../voice/order-draft.ts";
import { memberNumber, fold } from "./planner-fields.ts";
import type { TurnState } from "./planner.ts";

// A match covers a complete destination phrase. A member's name or a specific
// request for a dated report after a destination is never a bare navigation.
const destinations: Record<VoiceDestination, RegExp> = {
  home: /^(?:home|dashboard|inizio|inicio|pagina (?:iniziale|principal)|home page)$/,
  member_create:
    /^(?:(?:nuovo|nuevo|new) (?:socio|socia|member)|new member form|iscrizioni|dove si fanno le iscrizioni|alta de socios?|registration|signup)$/,
  members: /^(?:(?:lista|elenco|listado) (?:de |dei )?)?(?:soci|socios|members|member list)$/,
  products: /^(?:prodotti|productos|products|catalogo|catalog)$/,
  product_create: /^(?:nuovo prodotto|nuevo producto|new product|product form)$/,
  categories: /^(?:categorie|categorias|categories)$/,
  stock: /^(?:giacenze|inventario|stock|inventory)$/,
  warehouse: /^(?:magazzino|almacen|warehouse|lo que hay en el almacen)$/,
  finances: /^(?:finanze|finanzas|finances?)$/,
  expenses: /^(?:spese|gastos|expenses)$/,
  suppliers: /^(?:fornitori|proveedores|suppliers|vendors)$/,
  purchases: /^(?:acquisti|compras|purchases)$/,
  discounts: /^(?:sconti|descuentos|discounts)$/,
  cash: /^(?:cassa|caja|cash(?: desk| register)?|till)$/,
  cash_report: /^(?:informe de caja|report di cassa|cash report)$/,
  reports: /^(?:rapporti|informes|reports(?: screen)?|statistiche|estadisticas|statistics)$/,
  activity: /^(?:attivita|actividad|activity)(?: del club)?$/,
  profile: /^(?:mi |mio |my )?(?:profilo|perfil|profile)$/,
  settings: /^(?:impostazioni(?: del club)?|ajustes(?: del club)?|(?:club )?settings)$/,
  personalizations:
    /^(?:personalizzazioni|personalizaciones|branding|personalization|page for branding)$/,
  general_settings: /^(?:impostazioni generali|ajustes generales|general settings)$/,
  wallet_settings: /^(?:impostazioni monedero|ajustes de monedero|wallet settings)$/,
  theme_settings: /^(?:tema|tema visual|(?:visual )?theme)$/,
  collaborators: /^(?:collaboratori|colaboradores|collaborators|staff|elenco di chi collabora)$/,
  membership_settings: /^(?:impostazioni soci|ajustes de socios|membership settings)$/,
  membership_fees: /^(?:quote(?: associative)?|cuotas|membership fees|dove cambio le quote)$/,
  devices: /^(?:dispositivi|dispositivos|devices)$/,
  member_import:
    /^(?:importazione soci|importacion de socios|member import|import members|donde importo (?:el listado de )?socios)$/,
  access_control:
    /^(?:controllo accessi|control de (?:acceso|entrada)|access control|check-in history)$/,
};
export function navigate(text: string): VoiceDestination | undefined {
  const s = text
    .replace(/^(?:per favore|por favor|please|a proposito|oye|by the way),? /, "")
    .replace(/,? (?:per favore|por favor|please|for me|grazie|gracias|thanks|thank you)$/, "");
  if (/\b(?:non|no|don't|never|not|nunca)\b/.test(s)) return;
  if (
    /^(?:registrami|iscrivimi|apri(?:mi)?|registra|inscribe|register|create) (?:un |a )?(?:nuovo socio|new member|nuevo socio)$/.test(
      s,
    )
  )
    return "member_create";
  if (!/\b(?:scheda|ficha)\b/.test(s)) {
    const existing = voiceNavigationShortcut(s);
    if (existing) return existing;
  }
  const subject = s
    .replace(
      /^(?:puoi |potresti |posso |voglio |me puedes |puedes |podrias |necesito |me |can you |could you |can i |may i |could i |would you mind |let's |i need to |i want to |vorrei |quiero |queria )/,
      "",
    )
    .replace(
      /^(?:mi (?:accompagni|porti|mostri)|portami|accompagnami|controllare|consultare|mi serve|mi fai vedere|fammi vedere|fammi un salto|apri(?:mi|re)?|mostra(?:mi|re|rmi)?|vedere|vai|torna|crea|registra|abre(?:me)?|abrir|ponme|ensena(?:me|s)?|muestra(?:me)?|ver|consultar|vamos|llevas|llevame|pull up|bring up|tak(?:e|ing) me to|get to|where (?:do|can) i (?:see|find)|go to|show(?: me)?|open|start|add|create) /,
      "",
    )
    .replace(/^(?:solo |just |only )?/, "")
    .replace(
      /^(?:(?:l'|(?:un|una|al|alla|alle|nella|nello|nelle|il|la|le|i|a|an|los|las|el|the|our) )){1,2}/,
      "",
    )
    .replace(
      /^(?:pagina|schermata|sezione|pantalla|seccion|listino|list|page|screen) (?:degli|dei|della|delle|del|di|de|of) (?:(?:the|los|las|el|la) )?/,
      "",
    )
    .replace(/ (?:screen|page|section)$/, "");
  // Only an explicit section request can turn a financial noun into navigation.
  if (
    /^(?:incassi|ingresos|takings)$/.test(subject) &&
    /\b(?:pagina|schermata|pantalla|screen|page)\b/.test(s)
  )
    return "cash";
  // A bare destination is allowed for frequent controls. Do not treat
  // "member" or "product" alone as permission to edit a selected record.
  return (Object.keys(destinations) as VoiceDestination[]).find((k) =>
    destinations[k].test(subject),
  );
}
const ordinal = [
  ["primo", "prima", "primero", "primera", "first"],
  ["secondo", "seconda", "segundo", "segunda", "second"],
  ["terzo", "terza", "tercero", "tercera", "third"],
  ["quarto", "quarta", "cuarto", "cuarta", "fourth"],
  ["quinto", "quinta", "fifth"],
  ["sesto", "sesta", "sexto", "sexta", "sixth"],
  ["settimo", "settima", "septimo", "septima", "seventh"],
];
export function selection(text: string) {
  const s = text
    .replace(/^(?:apri(?:mi)?|scegli|abre(?:me)?|elige|muestrame|open|select|choose|show me) /, "")
    .replace(/^(?:il|el|la|the) /, "")
    .replace(/ one$/, "");
  return ordinal.findIndex((list) => list.includes(s)) + 1;
}

export function search(text: string, state: TurnState) {
  const cleaned = text.replace(/,? (?:por favor|please|per favore)$/i, "").trim();
  const member =
    /^(?:(?:apri(?:mi)?|mostrami|cerca(?:mi)?|busca(?:me)?|abre(?:me)?|m[uú]estrame|open|find|show(?: me)?|search for) )?(?:(?:il|el|al|the) )?(?:socio|socia|member|scheda|ficha|numero di socio|n[uú]mero de socio) (?:(?:n[uú]mero|number|#) )?(.+)$/i.exec(
      cleaned,
    );
  const product =
    /^(?:(?:apri(?:mi)?|mostrami|cerca(?:mi)?|busca(?:me)?|abre(?:me)?|open|find|show(?: me)?|search for) )?(?:(?:il|el|the) )?(?:prodotto|producto|product) (.+)$/i.exec(
      cleaned,
    );
  const plain = /^(?:cerca(?:mi)?|busca(?:me)?(?: a)?|find|search for) (.+)$/i.exec(cleaned);
  const raw = member?.[1] ?? product?.[1] ?? plain?.[1];
  if (
    !raw ||
    raw.length > 80 ||
    /\b(?:e|y|and|non|no|not|con|with|then|poi|cambia|edita|modifica|modifica|paga|pay|email|address|documento|dni|nuevo|nuovo|new)\b/i.test(
      raw,
    )
  )
    return;
  const query = member ? (memberNumber(raw) ?? raw) : raw;
  if (!/^[\p{L}\d'-]+(?: [\p{L}\d'-]+){0,5}$/u.test(query)) return;
  if (member || (plain && state.screen === "members"))
    return { name: "snoop_find_member", args: { query } };
  if (
    product ||
    (plain && ["stock", "warehouse", "products", "categories"].includes(state.screen ?? ""))
  )
    return { name: "snoop_find_product", args: { query } };
}

function orderItem(raw: string) {
  const words = raw.trim().split(" ");
  for (let size = Math.min(words.length - 1, 6); size > 0; size--) {
    const spoken = words.slice(0, size).join(" ");
    const amount = dictatedAmount(spoken, false, false, { quantity: true, utterance: raw });
    if (!amount || ambiguousQuantity(amount, raw)) continue;
    const product = words
      .slice(size)
      .join(" ")
      .replace(
        /^(?:botellas?|bottigli[ae]|bottles?|unidades?|unit[àa]|units?) (?:di |de |of )?/i,
        "",
      );
    if (
      !/^[\p{L}\d'-]+(?: [\p{L}\d'-]+){0,6}$/u.test(product) ||
      /\b(?:gr|gramos?|gramm[oi]|grams?|kg|euro|euros|and|y|e|piu|mas|more|twice|discount|menos|not|no|paga|salva|save)\b/i.test(
        fold(product),
      )
    )
      return;
    return { product, quantity: Number(amount) };
  }
}
export function cart(text: string, active = false) {
  const s = fold(text);
  if (
    /^(?:dimmi |dime |show me |what's )?(?:il |el |the )?(?:sub)?total(?:e)?(?: del pedido| dell'ordine| of the order)?$/.test(
      s,
    )
  )
    return { operation: "total" };
  if (
    /^(?:annulla|cancella|descarta|anula|clear|discard) (?:la |el |the )?(?:bozza(?: dell'ordine)?|borrador del pedido|order draft|cart)$/.test(
      s,
    )
  )
    return { operation: "clear" };
  const open =
    /^(?:(?:apri(?:mi)?|abre(?:me)?|open) (?:il |el |the )?)?(?:socio|member) (?:(?:numero|number) )?(\d{1,20}) (?:e |y |and )?(?:prepara(?:mi)?|apri|abre|open|prepare|start) (?:un |an |el |the )?(?:ordine|pedido|order)$/.exec(
      s,
    ) ??
    /^(?:(?:open|prepare|apri|prepara|abre) )?(?:un |an |el |the )?(?:ordine|pedido|order) (?:per|para|for) (?:il |el |the )?(?:socio|member) (?:(?:numero|number) )?(\d{1,20})$/.exec(
      s,
    );
  if (open) return { operation: "open", member_number: open[1] };
  if (active) {
    const change =
      /^(?:cambia|sostituisci|change|set) (?:(?:las|le|the|los|i|la|il|el) )?(.+) (?:por|a|con|to|for) (.+)$/i.exec(
        text,
      );
    if (change) {
      const quantity = dictatedAmount(change[2], false, false, { quantity: true, utterance: text });
      const product = orderItem(change[1])?.product ?? change[1];
      if (
        quantity &&
        !ambiguousQuantity(quantity, change[2]) &&
        !/\b(e|y|and|poi|then|luego)\b/.test(fold(product))
      ) {
        const parsed = orderArgs.safeParse({ operation: "set", items: [{ product, quantity }] });
        if (parsed.success) return parsed.data;
      }
      return;
    }
    const drop = /^(?:togli|rimuovi|quita|remove) (?:(?:il|el|la|the) )?(.+?)$/i.exec(text);
    if (drop && !/\b(e|y|and|from|del|dall|punto|dot|all|tutto|todo)\b/i.test(drop[1]))
      return { operation: "remove", items: [{ product: drop[1] }] };
  }
  const add = /^(?:aggiungi|a[nñ]ade|agrega|mete|add|put) (.+)$/i.exec(text);
  if (add) {
    const items = add[1].split(/ (?:e|y|and|pi[uù]|m[aá]s|plus) /i).map(orderItem);
    const parsed = orderArgs.safeParse({ operation: "add", items });
    if (parsed.success) return parsed.data;
  }
  const remove =
    /^(?:togli|rimuovi|quita|remove) (?:(?:il|el|la|the) )?(.+?) (?:dall['’]ordine|del pedido|from (?:the )?cart)$/i.exec(
      text,
    );
  if (remove && !/\b(e|y|and)\b/i.test(remove[1]))
    return { operation: "remove", items: [{ product: remove[1] }] };
}

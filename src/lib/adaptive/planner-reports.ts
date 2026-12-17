import {
  metrics,
  resolveAnalytics,
  type AnalyticsContext,
} from "../gervis-snoop/analytics-tool.ts";
import { madridToday } from "../member-administration.ts";
import { voiceInteger } from "../voice-numbers.ts";
import type { TurnState } from "./planner.ts";

const subjects: Partial<Record<(typeof metrics)[number], RegExp>> = {
  receipts:
    /\b(incass[oi]|incassato|abbiamo preso|entrato in cassa|entrato oggi|cobrado|ingresamos|ingresos|recaudado|recaudacion|receipts|collected|takings|took in)\b/,
  sales: /\b(ventas|sales|vendite)\b/,
  new_members:
    /\b(nuovi soci|soci (?:abbiamo )?registrat[oi]|socios nuevos|nuevos socios|new members|members (?:have )?joined|signups)\b/,
  expiring_memberships: /\b(scadon[oa]|in scadenza|vencen|caducan|expiring|expire)\b/,
  expenses: /\b(spese|gastos|expenses)\b/,
  new_products: /\b(nuovi prodotti|nuevos productos|new products)\b/,
  completed_orders: /\b(ordini completati|pedidos completados|completed orders)\b/,
  cancelled_orders: /\b(ordini annullati|pedidos cancelados|cancelled orders|canceled orders)\b/,
  stock_movements: /\b(movimenti di magazzino|movimientos de stock|stock movements)\b/,
};
const periods = {
  today: /\b(oggi|hoy|today)\b/,
  yesterday: /\b(ieri|ayer|yesterday)\b/,
  this_week: /\b(questa settimana|esta semana|this week)\b/,
  last_week: /\b(settimana (?:scorsa|passata)|semana pasada|last week)\b/,
  this_month: /\b(questo mese|este mes|this month)\b/,
  last_month: /\b(mese scorso|mes pasado|last month)\b/,
  next_week: /\b(prossima settimana|semana (?:proxima|que viene)|next week)\b/,
  next_month: /\b(prossimo mese|mes (?:proximo|que viene)|next month)\b/,
};
const dayNames = [
  "domenica domingo sunday",
  "lunedi lunes monday",
  "martedi martes tuesday",
  "mercoledi miercoles wednesday",
  "giovedi jueves thursday",
  "venerdi viernes friday",
  "sabato sabado saturday",
];
function priorWeekday(text: string, now: Date) {
  if (!/\b(scors[oa]|pasad[oa]|ultimo|last)\b/.test(text)) return;
  const day = dayNames.findIndex((names) =>
    names.split(" ").some((name) => text.split(" ").includes(name)),
  );
  if (day < 0) return;
  const utc = new Date(madridToday(now));
  utc.setUTCDate(utc.getUTCDate() - ((utc.getUTCDay() + 7 - day) % 7 || 7));
  return utc.toISOString().slice(0, 10);
}

const compare = /\b(confront[a-z]*|compar[a-z]*|versus|rispetto|diferencia con|vs)\b/;
const cash =
  /\b(contanti?|contante|efectivo|cash only|only cash|exclude card|escludi (?:i pagamenti con )?carta|sin tarjeta)\b/;
const explain =
  /\b(spiegamelo|ripeti|explicamelo|repitelo|explain it|say it again|repeat that|percentuale|porcentaje|percentage)\b/;
const excluded =
  /\b(profit|utile|guadagnato|ganado|bruto|lordo|gross|prima dei|before|reembolso|storni|refunds?|card only|solo (?:con )?(?:carta|tarjeta)|largest|highest|maggior[ei]|mas alto|escludi (?:i )?contanti|without cash|senza contanti|sin efectivo)\b/;

export function localReport(text: string, state: TurnState, now: Date) {
  if (
    excluded.test(text) ||
    /\b(e|y|and) (?:poi |then |luego )?(?:vedere|ver|show|open|apri|abre|confronta|compare)\b/.test(
      text,
    )
  )
    return;
  const metricsFound = metrics.filter((metric) => subjects[metric]?.test(text));
  const periodsFound = Object.entries(periods)
    .filter(([, re]) => re.test(text))
    .map(([k]) => k);
  if (metricsFound.length > 1 || periodsFound.length > 1) return;
  const weekday = priorWeekday(text, now);
  const period = periodsFound[0];
  if (/\b(chi ha aperto|quien abrio|who opened)\b/.test(text)) {
    if (!weekday && !["today", "yesterday"].includes(period)) return;
    const day =
      weekday ?? resolveAnalytics({ metric: "receipts", period }, undefined, now).context.from;
    return [{ name: "snoop_cash_openers_today", args: { day } }];
  }
  const last = /\b(?:ultim[oi] |ultimos |last )([\w -]+?) (?:giorni|dias|days)\b/.exec(text);
  const count = last && voiceInteger(last[1]);
  if (last && (!count || count > 366)) return;
  // Unknown date expressions should never silently narrow a query to today.
  if (
    !weekday &&
    /\b(lunedi|lunes|monday|martedi|martes|tuesday|mercoledi|miercoles|wednesday|giovedi|jueves|thursday|venerdi|viernes|friday|sabato|sabado|saturday|domenica|domingo|sunday|\d{4})\b/.test(
      text,
    )
  )
    return;
  if (
    !count &&
    !period &&
    !weekday &&
    /\b(settimana|semana|week|mese|mes|month|anno|year|ano|\d+|da|desde|since|between|from|domani|manana|tomorrow)\b/.test(
      text,
    )
  )
    return;
  const metric = metricsFound[0];
  const previous = state.analytics;
  const followUp =
    previous &&
    (period || count || weekday || cash.test(text) || compare.test(text) || explain.test(text));
  if (!metric && !followUp) return;
  if (!metric) {
    // Follow-up periods may inherit a subject only in an elliptical report
    // request, never just because another question contains a date.
    if (text.split(" ").length > 10) return;
    if (
      !compare.test(text) &&
      !cash.test(text) &&
      !explain.test(text) &&
      !count &&
      !/^(?:(?:e|y|and|quanto|cuanto|how much|what about|per|para|for) )*(?:oggi|ieri|today|yesterday|ayer|hoy|this week|last week|questa settimana|esta semana|mese scorso|last month|mes pasado)$/.test(
        text,
      )
    )
      return;
  }
  if (
    metric &&
    !period &&
    !weekday &&
    !count &&
    !/\b(quanto|cuanto|how much|incassato|today|incasso|ingresamos)\b/.test(text)
  )
    return;
  const comparing = compare.test(text);
  const alternate = comparing && previous && weekday;
  const cashOnly = cash.test(text) || (!metric && previous?.cash_only) || false;
  const filter = {
    ...(metric && { metric }),
    ...(alternate
      ? {}
      : weekday
        ? { from: weekday, to: weekday }
        : period
          ? { period }
          : count
            ? { last_days: count }
            : metric
              ? { period: "today" }
              : {}),
    cash_only: cashOnly,
    compare_previous:
      !alternate &&
      (comparing || (!metric && !period && !count && previous?.compare_previous) || false),
  };
  try {
    const { context } = resolveAnalytics(filter, previous, now);
    const other =
      alternate ||
      (!period && !metric && !count && !weekday && !comparing ? state.compare : undefined);
    const primary = explicitFilter(context);
    const calls = [{ name: "snoop_analytics", args: primary }];
    if (other)
      calls.push({
        name: "snoop_analytics",
        args: { ...primary, from: other, to: other, compare_previous: false },
      });
    state.analytics = context;
    state.compare = other;
    return calls;
  } catch {
    return;
  }
}
function explicitFilter({
  metric,
  from,
  to,
  cash_only,
  compare_previous,
  basis,
}: AnalyticsContext): Record<string, unknown> {
  if (compare_previous && basis === "week_to_date")
    return { metric, period: "this_week", cash_only, compare_previous };
  if (compare_previous && basis === "month_to_date")
    return { metric, period: "this_month", cash_only, compare_previous };
  if (compare_previous && basis === "month")
    return { metric, period: "last_month", cash_only, compare_previous };
  return { metric, from, to, cash_only, compare_previous };
}

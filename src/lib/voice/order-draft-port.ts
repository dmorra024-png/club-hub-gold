/// <reference types="vite/client" />
import { z } from "zod";
import type { AccountAccess } from "../access-context.ts";
import { applicationPorts } from "./application-ports.ts";
import {
  canDraftOrder,
  orderFailure,
  orderReply,
  orderRequest,
  type OrderRequest,
  type OrderResult,
} from "./order-draft.ts";

// Reads use the operator's current session and RLS. Only the authenticated
// gateway can request this port. Neither member data nor IDs enter the model.
async function lookupMember(clubId: string, numbers: string[]) {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data, error } = await supabase
    .from("members")
    .select("id,club_id,member_number")
    .eq("club_id", clubId)
    .in("member_number", numbers)
    .limit(2);
  return { data, error: error?.code };
}

type Options = {
  owner: string;
  access: AccountAccess;
  path: () => string;
  current: () => boolean;
  navigate: (to: string) => Promise<void>;
  lookup?: typeof lookupMember;
};
const uuid = z.string().uuid();
const seen = new Set<string>();
const active = new Set<string>();

// Do not unmount an operator's in-progress edit when opening a different route.
// Values remain inside this synchronous comparison and never enter a receipt.
function hasOpenEdit(owner: string) {
  if (
    ["member.form", "product.form", "category.form"].some((name) =>
      applicationPorts.get(owner, name),
    )
  )
    return true;
  const editor = applicationPorts.get(owner, "member.edit");
  if (!editor) return false;
  if (!editor.ready?.()) return true;
  const before = editor.baseline?.();
  const after = editor.snapshot?.();
  return !before || !after || Object.keys(before).some((key) => after[key] !== before[key]);
}

async function apply(request: OrderRequest, opt: Options): Promise<OrderResult> {
  const { owner, access } = opt;
  const { member_number, operation } = request.query;
  if (!canDraftOrder(access) || !access.clubId) return orderFailure("permission");
  const scope = z.tuple([uuid, uuid]).safeParse(JSON.parse(owner));
  if (!scope.success || scope.data[1] !== access.clubId) return orderFailure("permission");
  if (!opt.current()) return orderFailure("stale");
  // Finish before the gateway's 14 s receipt timeout, even on a cold mobile navigation.
  const deadline = performance.now() + 12000;
  const path = () => opt.path().replace(/\/$/, "");
  const start = path();
  const valid = () => opt.current() && performance.now() < deadline;
  const match = /^\/soci\/([^/]+)(\/pedido)?$/.exec(start);
  const selected = uuid.safeParse(match?.[1]).data;
  const inCart = !!match?.[2];
  if (!inCart && operation !== "open" && operation !== "add")
    return orderFailure("member_required");
  if (["/soci/nuovo", "/productos/nuevo", "/soci/importar"].includes(start))
    return orderFailure("draft_busy");

  let id = selected;
  if (member_number) {
    // Older clubs may store an unpadded number, newer ones use seven digits.
    // If both exist, the spoken number is not enough to pick one safely.
    const numbers = [...new Set([member_number, member_number.padStart(7, "0")])];
    const { data, error } = await (opt.lookup ?? lookupMember)(access.clubId, numbers);
    if (!valid() || path() !== start) return orderFailure("stale");
    if (error || !Array.isArray(data))
      return orderFailure(error === "42501" ? "permission" : "unavailable");
    if (!data.length) return orderFailure("member_not_found");
    if (data.length !== 1) return orderFailure("member_ambiguous");
    const row = data[0];
    if (
      row.club_id !== access.clubId ||
      !numbers.includes(row.member_number) ||
      !uuid.safeParse(row.id).success
    )
      return orderFailure("unverified");
    if (inCart && selected !== row.id) return orderFailure("wrong_member");
    id = row.id;
  }
  if (!id) return orderFailure("member_required");
  const card = "/soci/" + id;
  const destination = card + "/pedido";
  async function mounted(to: string, name: string) {
    const before = path();
    if (before !== to) await opt.navigate(to);
    // Router promises can settle one render before the component is committed.
    while (valid() && before !== to && path() === before)
      await new Promise((resolve) => setTimeout(resolve, 16));
    const onRoute = () => valid() && path() === to;
    const port = await applicationPorts.wait(owner, name, onRoute, deadline - performance.now());
    if (!onRoute() || port.snapshot?.().memberId !== id) throw Error("SNOOP_ORDER_STALE");
    return port;
  }
  if (!inCart) {
    if (path() !== card && hasOpenEdit(owner)) return orderFailure("draft_busy");
    await mounted(card, "member.sections");
    if (hasOpenEdit(owner)) return orderFailure("draft_busy");
  }
  if (!valid() || path() !== (inCart ? destination : card)) return orderFailure("stale");
  const port = await mounted(destination, "order.draft");
  if (!valid() || path() !== destination) return orderFailure("stale");
  return port.order?.(request) ?? orderFailure("unverified");
}

export async function handleOrderDraft(request: OrderRequest, opt: Options) {
  const reply = (result: OrderResult) =>
    orderReply.parse({ type: "AppOrderDraftResult", id: request.id, result });
  const parsed = orderRequest.safeParse(request);
  if (!parsed.success) return reply(orderFailure("unverified"));
  // IDs only. A replay, even after an uncertain UI receipt, cannot append a
  // second line. The gateway also deduplicates provider function-call IDs.
  const key = JSON.stringify([opt.owner, request.id]);
  if (seen.has(key)) return reply(orderFailure("stale"));
  seen.add(key);
  if (seen.size > 512) seen.delete(seen.values().next().value!);
  if (active.has(opt.owner)) return reply(orderFailure("draft_busy"));
  active.add(opt.owner);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return reply(
      await Promise.race([
        apply(parsed.data, opt),
        new Promise<OrderResult>((resolve) => {
          timer = setTimeout(() => resolve(orderFailure("unverified")), 12500);
        }),
      ]),
    );
  } catch {
    return reply(orderFailure(opt.current() ? "unverified" : "stale"));
  } finally {
    clearTimeout(timer);
    active.delete(opt.owner);
  }
}

import { z } from "zod";
import type { AccountAccess } from "../access-context.ts";
import { checkoutDecimal } from "../order-checkout.ts";

export function canDraftOrder(access: AccountAccess) {
  return (
    access.status === "active" &&
    access.role === "admin" &&
    !!access.clubId &&
    access.permissions.includes("manage_members") &&
    access.permissions.includes("use_cash")
  );
}

const operations = ["open", "add", "set", "remove", "total", "clear"] as const;
const quantity = z
  .union([
    z.number().finite(),
    z
      .string()
      .regex(/^\d{1,6}(?:[.,]\d{1,3})?$/)
      .transform((v) => Number(v.replace(",", "."))),
  ])
  .refine((n) => n > 0 && n <= 100000 && checkoutDecimal(String(n), 3) !== null);

const item = z
  .object({
    product: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\p{Cc}<>]+$/u),
    quantity: quantity.optional(),
    amount_cents: z.number().int().positive().max(2147483647).optional(),
    unit: z.enum(["unit", "gr"]).optional(),
  })
  .strict();

export const orderArgs = z
  .object({
    operation: z.enum(operations),
    member_number: z
      .string()
      .trim()
      .regex(/^\d{1,20}$/)
      .optional(),
    items: z.array(item).min(1).max(20).optional(),
  })
  .strict()
  .refine(({ operation, items }) => {
    if (operation === "clear" || operation === "total") return !items;
    if (!items) return operation === "open";
    if (operation === "remove")
      return items.every((i) => i.quantity === undefined && i.amount_cents === undefined);
    return items.every((i) => (i.quantity === undefined) !== (i.amount_cents === undefined));
  });

export const orderDraftTool = {
  name: "snoop_order_draft",
  description:
    "ONLY a reversible checkout cart in the current member's order. Open by exact member_number or visible card. For names use member search and selection first. open can include items. add all items from a phrase together. set replaces the quantity, remove deletes the named line, total reads the current cart, clear discards the draft only on explicit request. Never pay or submit. If ambiguous ask the operator for an exact name from the choices displayed. Total in cents uses the existing checkout price, never assume a discount has applied. Never retry a mutation after an uncertain result.",
  defer_until_eot: true,
  parameters: {
    type: "object",
    properties: {
      operation: { type: "string", enum: [...operations] },
      member_number: {
        type: "string",
        description: "Digits only, keep leading zeros. Omit for current card or cart.",
      },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            product: {
              type: "string",
              description: "Full dictated name, exclude quantity and packaging.",
            },
            quantity: {
              type: "number",
              description:
                "Explicit units or grams, up to 3 decimals. For set give only the final value.",
            },
            amount_cents: {
              type: "integer",
              description:
                "Only for an explicit money amount for a by-weight item instead of quantity. 4.05 euros = 405.",
            },
            unit: {
              type: "string",
              enum: ["unit", "gr"],
              description: "Only if stated explicitly.",
            },
          },
          required: ["product"],
          additionalProperties: false,
        },
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const orderRequest = z
  .object({
    type: z.literal("AppOrderDraft"),
    id: z.string().uuid(),
    query: orderArgs,
    aliases: z
      .array(
        z
          .object({ phrase: z.string().min(1).max(160), target: z.string().min(1).max(160) })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();
const orderResult = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      status: z.enum(["opened", "updated", "cleared", "read"]),
      lines: z.number().int().min(0).max(100),
      total_cents: z.number().int().min(0).max(2147483647),
      unit: z.enum(["EUR", "credits"]),
      discount: z.enum(["assigned_review_required", "none", "unavailable"]),
      manual_confirmation_required: z.literal(true),
      persisted: z.literal(false),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      status: z.literal("rejected"),
      reason: z.enum([
        "permission",
        "member_required",
        "member_not_found",
        "member_ambiguous",
        "wrong_member",
        "unavailable",
        "draft_busy",
        "ambiguous",
        "not_found",
        "quantity",
        "stock",
        "not_in_cart",
        "manual_review",
        "unverified",
        "stale",
      ]),
      item: z.number().int().min(1).max(20).optional(),
      persisted: z.literal(false),
    })
    .strict(),
]);
export const orderReply = z
  .object({ type: z.literal("AppOrderDraftResult"), id: z.string().uuid(), result: orderResult })
  .strict();

export type OrderRequest = z.infer<typeof orderRequest>;
export type OrderQuery = z.infer<typeof orderArgs>;
export type OrderResult = z.infer<typeof orderResult>;
export type OrderRejection = Extract<OrderResult, { ok: false }>;
export function orderFailure(reason: OrderRejection["reason"], item?: number): OrderRejection {
  return {
    ok: false,
    status: "rejected",
    reason,
    ...(item === undefined ? {} : { item }),
    persisted: false,
  };
}

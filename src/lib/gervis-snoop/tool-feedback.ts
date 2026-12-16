/**
 * Feedback for Gervis only. Errors do not grant any capability and do not
 * mutate data: they inform the model how to recover from the last real tool
 * receipt without misrepresenting an application failure as an authorization
 * denial. The underlying server result remains authoritative.
 */
type GervisRejection = {
  ok: boolean;
  code?: string;
  reason?: string;
  persisted?: boolean;
  status?: string;
};

const HINTS = {
  reconciliation: "The result is uncertain or the backend reports persisted work. Preserve the authoritative receipt. Do not repeat this operation or claim that nothing was saved. Use an authorized status/read tool to reconcile the outcome; ask for administrative review if verification is unavailable.",

  permission: "The CURRENT authenticated account lacks authorization for this action. Do not retry with different arguments or claim that an administrator granted access. Offer an authorized alternative.",
  format: "The model supplied invalid tool arguments. This is NOT a user permission failure. Keep the conversation going. Inspect returned fields and machine error codes, fix the representation only and retry once if the user's intent is clear. For literal_transcript_mismatch or ambiguous_identifier, ask the operator to spell the uncertain value; do not choose an identity, email or number by guess. Never guess missing fields.",
  declined: "The operator already refused an optional field. Respect that choice and continue with other required fields. This is NOT a permission failure.",
  category: "The requested category was not verified in this club. Search authorized categories or ask the operator to choose; do not invent one. This is NOT a permission failure.",
  unknown: "The application did not complete this operation. Do not claim permission was denied, nor that any form was saved. Ask one useful question or offer an authorized next step.",
} as const;

export function gervisToolFeedback(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = input as GervisRejection;
  if (value.ok !== false) return input;
  // Error decoration must never rewrite an authoritative persistence outcome.
  // In particular a timeout is not evidence that an operation did not happen.
  if (value.status === "uncertain" || value.persisted === true) {
    return { ...value, error_kind: "reconciliation", recovery: HINTS.reconciliation };
  }
  const reason = value.reason === "permission" ? "permission"
    : value.reason === "format" ? "format"
    : value.reason === "declined" ? "declined"
    : value.code === "SNOOP_UNKNOWN_CATEGORY" || value.code === "SNOOP_CATEGORY_CONTEXT_REQUIRED" ? "category"
    : "unknown";
  return {
    ...value,
    status: "rejected" as const,
    persisted: false as const,
    error_kind: reason,
    recovery: HINTS[reason],
  };
}

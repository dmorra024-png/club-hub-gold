import type { ConversationProposalValue } from "../snoop-conversation.ts";

/**
 * Feedback is based ONLY on the app's validated receipt; it cannot turn a
 * draft into a saved record. It helps the conversational agent continue the
 * current task instead of asking the operator to start again.
 */
export function gervisTaskFeedback(
  proposal: ConversationProposalValue,
  outcome: {
    ok: boolean;
    status: string;
    persisted: boolean;
    applied?: readonly string[];
    skipped?: readonly string[];
    code?: string;
  },
): {
  ok: boolean;
  status: string;
  persisted: boolean;
  applied?: readonly string[];
  skipped?: readonly string[];
  code?: string;
  next_step?: string;
} {
  if (!outcome.ok || outcome.status === "rejected") {
    if (outcome.code === "ACCESS_DISABLED") return {
      ...outcome,
      next_step: "The club has disabled access control. The screen did not open. Keep the existing form and do not enable anything.",
    };
    return {
      ...outcome,
      next_step:
        outcome.code === "FIELD_UNSUPPORTED"
          ? "The currently mounted form has NO compatible voice-editing field of this type. Do NOT say the club disabled it. Explain that this operation is unsupported, preserve other data and offer the manual form."
          : outcome.code === "FIELD_READ_ONLY"
            ? "The real form reports this field as read-only RIGHT NOW, not club-disabled. Preserve the draft, explain the editing restriction and offer manual review."
            : outcome.code === "FIELD_DISABLED"
              ? "The actual club configuration marks this field hidden or disabled. Report the specific configuration restriction without guessing about other fields; preserve previous draft values."
              : outcome.code === "FORM_NOT_APPLIED"
                ? "The form did not confirm the requested value. Do NOT claim it was applied. Keep the conversation active and ask the operator to check the visible field."
                : outcome.code === "STOCK_DRAFT_UNAVAILABLE"
                  ? "The stock movement was NOT prepared and inventory did NOT change. Ask the operator to check the exact existing product and signed quantity, or open the stock list to choose. Treat this as a preparation failure, not an authorization decision."
                  : outcome.code === "PRODUCT_NOT_FOUND"
                    ? "No active product matched the request. Ask for the exact name. Do not invent a stock balance or change inventory."
                    : outcome.code === "PERMISSION_DENIED"
                      ? "The current operator lacks permission for this action. Do not retry."
                      : outcome.code === "MEMBER_NOT_FOUND"
                        ? "No matching existing member was found in the authorized club. Keep the member search open; ask for surname, member number or corrected spelling. Do not open the new member form."
                        : outcome.code === "MEMBER_SEARCH_UNAVAILABLE"
                          ? "The real club member search failed. Do NOT report zero results or permission denied. Offer a retry or the manual member list."
                          : outcome.code === "SURNAME_SPELLING_UNCLEAR"
                            ? "The surname was NOT corrected. Keep name, date and other form fields unchanged. Ask for the FULL surname to be spelled letter by letter; never append a sound or suffix to the existing surname."
                            : outcome.code === "EMAIL_CORRECTION_UNCLEAR"
                              ? "The member email correction was NOT applied. Do not retry blindly or claim success. Ask the operator to spell the complete corrected address with arroba and punto. Preserve all earlier form fields."
                              : outcome.code === "STALE"
                                ? "The operator changed screens. Ask if they want to resume this task; never retry a write."
                                : "This step was not completed. Explain the real error, retain previous confirmed progress and ask for the next safe step.",
    };
  }
  if (
    outcome.status === "prepared" &&
    outcome.skipped?.length &&
    ["member", "member_edit", "product", "administrative_draft", "cash_draft"].includes(
      proposal.intent,
    )
  ) {
    return {
      ...outcome,
      next_step: outcome.applied?.length
        ? "Only the fields listed in applied were updated in the form draft. Fields listed in skipped were NOT changed; preserve manual edits and do not claim those corrections succeeded. Keep the remaining draft and ask for manual review of the skipped fields. Nothing was saved."
        : "No requested field was applied. Fields listed in skipped were preserved, including manual edits. Do not claim the requested correction succeeded or resend it blindly. Keep the draft and ask for manual review of the skipped fields. Nothing was saved.",
    };
  }
  if (outcome.code === "PRODUCT_AMBIGUOUS")
    return {
      ...outcome,
      next_step:
        "Multiple products match. Ask the operator to select one on screen. No stock movement has been confirmed or applied.",
    };
  if (proposal.intent === "search" && proposal.target === "products" && outcome.status === "opened")
    return {
      ...outcome,
      next_step:
        "The filtered product list is open. Do not guess its stock or prices. Use authorized reads to check values.",
    };
  if (
    proposal.intent === "search" &&
    proposal.target === "members" &&
    outcome.status === "opened"
  ) {
    return {
      ...outcome,
      next_step:
        outcome.code === "MEMBER_AMBIGUOUS"
          ? "Multiple possible members were found. Ask the operator to choose in the existing member list; NEVER select a member by guess."
          : "The authenticated member search ran in the existing member UI. If one match was verified its ficha was opened. Do not invent personal details or claim any record was changed.",
    };
  }
  if (proposal.intent === "navigate" && outcome.status === "opened") {
    const next_step =
      proposal.target === "member_create"
        ? "The NEW MEMBER form is open. Ask for one missing member detail, then fill it through the existing authorized draft tool. The member has NOT been registered."
        : proposal.target === "product_create"
          ? "The NEW PRODUCT form is open. Ask for the next required product detail; preserve already edited fields. The product has NOT been saved."
          : "The requested section is open. Continue with the operator's next request, using scoped reads or drafts when needed.";
    return { ...outcome, next_step };
  }
  if (proposal.intent === "member" && outcome.status === "prepared") {
    return {
      ...outcome,
      next_step:
        "The member FORM draft was updated with the acknowledged fields only. Keep other fields unchanged. Briefly acknowledge without reading values aloud. Ask only for a missing required detail. Wait for human Save; no member was registered.",
    };
  }
  if (proposal.intent === "product" && outcome.status === "prepared") {
    return {
      ...outcome,
      next_step:
        "The product FORM draft was updated. Briefly acknowledge without reading back visible values. Do not re-send or erase previous fields. Continue gathering missing required values; manual Save is still required.",
    };
  }
  if (proposal.intent === "stock_draft" && outcome.status === "prepared") {
    return {
      ...outcome,
      next_step:
        "A stock movement is staged for HUMAN confirmation, not applied. Verify product and signed quantity; do not claim inventory changed.",
    };
  }
  return outcome;
}

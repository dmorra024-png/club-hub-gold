import { memberFields } from "../snoop-conversation.ts";

/** Delete only a verified local-part separator. Never edit the domain. */
function removeAt(value: string, index: number) {
  const at = value.indexOf("@");
  if (index < 1 || index >= at - 1 || value[index] !== "." || at !== value.lastIndexOf("@"))
    return null;
  const corrected = value.slice(0, index) + value.slice(index + 1);
  return memberFields.shape.email.safeParse(corrected).success ? corrected : null;
}

export function removeSingleLocalEmailDot(value: string) {
  const local = value.split("@", 1)[0];
  const index = local.indexOf(".");
  const result = index === local.lastIndexOf(".") ? removeAt(value, index) : null;
  if (result === null) throw Error("SNOOP_EMAIL_CORRECTION_UNCLEAR");
  return result;
}

/** Resolve named neighbours only within the current voice-owned mailbox.
 * Reject missing or repeated pairs, preserving all other punctuation. */
export function correctEmailDot(utterance: string, current: string): string | null {
  if (!utterance || utterance.length > 240 || current.length > 254) return null;
  const text = utterance.trim().replace(/\s+/g, " ").replace(/[.!]$/, "").trim();
  const anchors =
    /^(?:(?:leva|togli|rimuovi) il punto (?:tra|fra)|(?:quita|elimina) el punto entre|(?:remove|delete) the (?:dot|period) between) ([\w+-]+) (?:e|y|and) ([\w+-]+)$/iu.exec(
      text,
    );
  if (!anchors) return null;
  const parts = current.split("@", 1)[0].toLowerCase().split(".");
  const matches = parts.flatMap((part, index) =>
    part === anchors[1].toLowerCase() && parts[index + 1] === anchors[2].toLowerCase()
      ? [index]
      : [],
  );
  if (matches.length !== 1) return null;
  return removeAt(current, parts.slice(0, matches[0] + 1).join(".").length);
}

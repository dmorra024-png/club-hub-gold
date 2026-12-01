import type { VoiceFieldCapability } from "./application-ports.ts";

/** All fields are interpreted against the mounted form's runtime capabilities,
 * never an LLM-supplied "enabled" claim or an inferred club configuration.
 */
export function assertWritableVoiceFields(
  patch: Readonly<Record<string, string>>,
  fields: Readonly<Record<string, VoiceFieldCapability>>,
) {
  for (const key of Object.keys(patch)) {
    const field=fields[key];
    if (!field) throw Error("SNOOP_FORM_FIELD_UNSUPPORTED");
    if (!field.visible) throw Error("SNOOP_MEMBER_FIELD_DISABLED");
    if (!field.editable) throw Error("SNOOP_FORM_FIELD_READ_ONLY");
  }
}

/** Equality of the actual rendered representation, used by ownership and receipts. */
export function sameVoiceFieldValue(a: unknown, b: unknown, field?: VoiceFieldCapability) {
  if (a === b) return true;
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (field?.type === "number") {
    const numeric = (v:string) => /^\d+(?:[.,]\d+)?$/.test(v) ? Number(v.replace(",", ".")) : NaN;
    return Number.isFinite(numeric(a)) && numeric(a) === numeric(b);
  }
  if (field?.type === "choice") return a.trim().toLocaleLowerCase("es") === b.trim().toLocaleLowerCase("es");
  return false;
}

/** A returned tool success must reflect the actual UI snapshot, not only
 * a setState call. No field values leave this browser-side function.
 */
export async function awaitVoicePatchApplied(
  snapshot: () => Readonly<Record<string, string>>,
  applied: Readonly<Record<string, string>>,
  current: () => boolean,
  timeoutMs=1500,
  fields?: Readonly<Record<string, VoiceFieldCapability>>,
) {
  if (!Object.keys(applied).length) return;
  const until=performance.now()+timeoutMs;
  while (current() && performance.now()<until) {
    const currentValues=snapshot();
    if (Object.entries(applied).every(([key,value])=>{
      return sameVoiceFieldValue(currentValues[key], value, fields?.[key]);
    })) return;
    await new Promise<void>(resolve=>setTimeout(resolve,20));
  }
  throw Error("SNOOP_FORM_NOT_APPLIED");
}

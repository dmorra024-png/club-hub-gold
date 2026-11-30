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
      const observed=currentValues[key];
      if (observed === value) return true;
      // A conditional form field may be absent until React renders it.
      // Treat that as not-yet-applied, not an exception or a false receipt.
      if (typeof observed !== "string") return false;
      if (fields?.[key]?.type === "number") {
        const numeric = (v:string) => /^\d+(?:[.,]\d+)?$/.test(v)
          ? Number(v.replace(",", ".")) : NaN;
        return Number.isFinite(numeric(observed)) &&
          numeric(observed) === numeric(value);
      }
      if (fields?.[key]?.type === "choice")
        return observed.trim().toLocaleLowerCase("es") === value.trim().toLocaleLowerCase("es");
      return false;
    })) return;
    await new Promise<void>(resolve=>setTimeout(resolve,20));
  }
  throw Error("SNOOP_FORM_NOT_APPLIED");
}

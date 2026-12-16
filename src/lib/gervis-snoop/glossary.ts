import { z } from "zod";
import {
  approveGervisLearning,
  forgetGervisLearning,
  type GervisLearningStore,
} from "./learning.ts";

// A constrained vocabulary, never raw history, free-form agent instructions or arbitrary settings.
const term = z
  .string()
  .trim()
  .min(2)
  .regex(/^[\p{L}][\p{L} '&.-]+$/u);
const item = z.object({ phrase: term.max(60), meaning: term.max(100) }).strict();
export const glossaryRequest = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list") }).strict(),
  z
    .object({
      operation: z.enum(["approve", "remove"]),
      item,
      confirmed: z.literal(true),
      requestId: z.string().uuid(),
    })
    .strict(),
]);
export type GlossaryInput = z.infer<typeof glossaryRequest>;
export type GlossaryPair = z.infer<typeof item>;

export async function administerGlossary(
  store: GervisLearningStore,
  clubId: string,
  userId: string,
  input: unknown,
) {
  const data = glossaryRequest.parse(input);
  const read = async () =>
    (await store.list(clubId))
      .filter((e) => e.clubId === clubId && e.kind === "pronunciation")
      .map(({ phrase, meaning }) => item.parse({ phrase, meaning }));
  const before = await read();
  if (data.operation === "list") return { status: "read" as const, items: before, requestId: null };
  const entry = { kind: "pronunciation" as const, ...data.item };
  const old = before.find((i) => i.phrase === entry.phrase);
  if (data.operation === "approve" && !old && before.length >= 20)
    throw Error("GERVIS_GLOSSARY_LIMIT");
  const matches = (e: GlossaryPair | undefined) =>
    data.operation === "remove" ? !e : e?.meaning === entry.meaning;
  if (matches(old))
    return { status: "verified" as const, items: before, requestId: data.requestId };
  if (data.operation === "remove" && old?.meaning !== entry.meaning)
    throw Error("GERVIS_GLOSSARY_CONFLICT");
  const authorization = {
    confirmed: data.confirmed,
    canManage: true,
    clubId,
    userId,
    at: new Date().toISOString(),
  };
  const result =
    data.operation === "approve"
      ? await approveGervisLearning(store, authorization, entry)
      : await forgetGervisLearning(store, authorization, entry);
  if (!result.ok) throw Error("GERVIS_GLOSSARY_REJECTED");
  const after = await read();
  if (!matches(after.find((i) => i.phrase === entry.phrase)))
    throw Error("GERVIS_GLOSSARY_UNCERTAIN");
  return { status: "verified" as const, items: after, requestId: data.requestId };
}

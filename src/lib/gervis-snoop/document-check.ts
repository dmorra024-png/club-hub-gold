import { z } from "zod";

export const documentCheck = z.enum([
  "checking",
  "no_match",
  "duplicate",
  "forbidden",
  "unavailable",
]);
export type DocumentCheck = z.infer<typeof documentCheck>;

export function documentProbe(club: string, value: string) {
  const number = value.toUpperCase().replace(/[ .-]/g, "");
  if (!z.uuid().safeParse(club).success || !/^(?:[0-9]{8}|[XYZ][0-9]{7})[A-Z]$/.test(number))
    return;
  return { p_action: "check" as const, p_club: club, p_request: null, p_rows: [number] };
}

// The read-only check echoes only submitted keys found in the actor's current club.
// A malformed response can never establish that the submitted key is available.
export function documentVerdict(
  expected: string,
  data: unknown,
  error: { code?: string } | null,
): DocumentCheck {
  if (error) return error.code === "42501" ? "forbidden" : "unavailable";
  if (!Array.isArray(data)) return "unavailable";
  if (!data.length) return "no_match";
  return data.length === 1 && data[0] === expected ? "duplicate" : "unavailable";
}

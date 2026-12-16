import test from "node:test";
import assert from "node:assert/strict";
import { documentProbe, documentVerdict } from "../src/lib/gervis-snoop/document-check.ts";
import { summarizeForm } from "../src/lib/gervis-snoop/workspace.ts";
import type { VoicePort } from "../src/lib/voice/application-ports.ts";
const club = "11111111-1111-4111-8111-111111111111";
test("voice duplicate check permits only one complete ID and the non-mutating action", () => {
  assert.deepEqual(documentProbe(club, "00-000 000t"), {
    p_club: club,
    p_action: "check",
    p_request: null,
    p_rows: ["00000000T"],
  });
  assert.equal(documentProbe(club, "X0000000T")?.p_rows[0], "X0000000T");
  assert.equal(documentProbe(club, "1234"), undefined);
  assert.equal(documentProbe(club, "12345678Z or 00000000T"), undefined);
  assert.equal(documentProbe("", "12345678Z"), undefined);
});
test("duplicate evidence rejects malformed responses and separates permissions from a technical issue", () => {
  const id = "12345678Z";
  assert.equal(documentVerdict(id, [id], null), "duplicate");
  assert.equal(documentVerdict(id, [], null), "no_match");
  for (const bad of [null, {}, [id, "X0000000T"], ["00000000T"], false, ""]) {
    assert.equal(documentVerdict(id, bad, null), "unavailable");
  }
  assert.equal(documentVerdict(id, [], { code: "42501" }), "forbidden");
  assert.equal(documentVerdict(id, [], { code: "57014" }), "unavailable");
});
test("GERVIS only sees the duplicate flag on the visible form, without the identifier", () => {
  let visible = true;
  const port: VoicePort = {
    snapshot: () => ({ dni_number: "12345678Z" }),
    documentCheck: () => "duplicate",
    fieldCapabilities: () => ({
      dni_number: { visible, editable: true, required: true, type: "identifier" },
    }),
  };
  const form = summarizeForm("member_create", port);
  assert.equal(form.document_check, "duplicate");
  assert.doesNotMatch(JSON.stringify(form), /12345678/);
  visible = false;
  assert.equal(summarizeForm("member_create", port).document_check, undefined);
});

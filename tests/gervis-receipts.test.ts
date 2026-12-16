import { test } from "node:test";
import assert from "node:assert/strict";
import { gatewayEvent } from "../src/lib/voice/gateway-events.ts";

const id = "a0000000-0000-4000-8000-000000000001";
const token = "b0000000-0000-4000-8000-000000000001";
test("voice confirmations require the request identity and a verified terminal status", () => {
  const valid = { type: "AppExecutionResult", id, status: "completed" };
  assert(gatewayEvent.safeParse(valid).success);
  for (const change of [
    { id: undefined },
    { id: "free-text" },
    { status: "saved" },
    { status: true },
  ])
    assert(!gatewayEvent.safeParse({ ...valid, ...change }).success);
});

test("voice wallet review rejects a missing receipt attestation or review token", () => {
  for (const action of ["wallet.topup", "wallet.topup.reverse"]) {
    const review = { type: "AppExecutionPrepared", id, token, action };
    for (const attestation of [undefined, "", "   ", 1])
      assert(
        !gatewayEvent.safeParse({ ...review, summary: { label: "Recarga", attestation } }).success,
      );
    const summary = { label: "Recarga", attestation: "Confirmo el cobro" };
    assert(!gatewayEvent.safeParse({ ...review, summary, token: null }).success);
    assert(gatewayEvent.safeParse({ ...review, summary }).success);
  }
});

test("bad read results cannot display invented totals or unexpected metrics", () => {
  const summary = {
    count: 4,
    metric: "new_members",
    scope: "club",
    from: "2026-03-10",
    to: "2026-03-10",
  };
  const result = { type: "AppActivityResult", summary };
  assert(gatewayEvent.safeParse(result).success);
  for (const change of [{ count: -1 }, { count: 0.25 }, { metric: "confirmed" }, { scope: "all" }])
    assert(!gatewayEvent.safeParse({ ...result, summary: { ...summary, ...change } }).success);
  assert(
    !gatewayEvent.safeParse({ type: "AppCashResult", summary: { scope: "club", cents: 17.5 } })
      .success,
  );
});

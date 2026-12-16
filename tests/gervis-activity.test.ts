import { test } from "node:test";
import assert from "node:assert/strict";
import type { AccountAccess } from "../src/lib/access-context.ts";
import { voiceActivitySummary } from "../src/lib/gervis-snoop/activity-summary.server.ts";
import { gervisOriginAllowed } from "../src/lib/deepgram-pilot-policy.ts";
import { agentSettings } from "../src/lib/voice/agent-settings.server.ts";
import { voiceInspect } from "../src/lib/voice/inspect.server.ts";
import { gervisReadFailure } from "../src/lib/gervis-snoop/read-arguments.ts";

const clubId = "00000000-0000-4000-8000-000000000101";
const actor = "00000000-0000-4000-8000-000000000001";
const access: AccountAccess = {
  status: "active",
  role: "admin",
  clubId,
  clubName: "Synthetic",
  clubLogo: null,
  permissions: ["manage_members", "manage_products", "view_reports"],
};
const options = {
  url: "https://bnwanxbmprbymbutoths.supabase.co",
  key: "synthetic",
  jwt: "token",
  actor,
  access,
};
const now = new Date("2026-03-29T19:00:00Z");
const memberQuery = { metric: "new_members", last_days: 1 };

test("Only a server-enabled, exact HTTPS origin can use the GERVIS toolset", () => {
  const target = new URL("https://gervis-test.invalid/api/snoop-deepgram/socket");
  assert(gervisOriginAllowed(target, "true", target.origin));
  assert(!gervisOriginAllowed(target, "false", target.origin));
  for (const origin of [
    "",
    "http://gervis-test.invalid",
    "*",
    "https://gervis-test.invalid:8443",
    "https://gervis-test.invalid.evil.example",
    "https://gervis-test.invalid/",
    "https://user@gervis-test.invalid",
  ])
    assert(!gervisOriginAllowed(target, "true", origin));
  const old = new URL("https://gervis-snoop-snoop-pilot.dmorra024.workers.dev");
  assert(gervisOriginAllowed(old, "true", ""));
  assert(!gervisOriginAllowed(old, "true", target.origin));
  for (const enabled of [true, false]) {
    const settings = agentSettings("en", 48000, undefined, false, false, enabled);
    assert.equal(
      settings.agent.think.functions.some((f) => f.name === "snoop_activity_summary"),
      enabled,
    );
  }
});

test("Club activity uses only authenticated HEAD counts with Madrid DST boundaries", async () => {
  const result = await voiceActivitySummary(
    {
      ...options,
      fetch: async (input, init) => {
        const url = new URL(String(input));
        assert.equal(init?.method, "HEAD");
        assert.equal(init?.redirect, "manual");
        assert.equal(url.pathname, "/rest/v1/members");
        assert.equal(url.searchParams.get("club_id"), "eq." + clubId);
        assert.equal(url.searchParams.get("select"), "id");
        assert.deepEqual(url.searchParams.getAll("created_at"), [
          "gte.2026-03-28T23:00:00.000Z",
          "lt.2026-03-29T22:00:00.000Z",
        ]);
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer token");
        assert.equal(new Headers(init?.headers).get("prefer"), "count=exact");
        return new Response(null, { headers: { "content-range": "0-999/1289" } });
      },
    },
    memberQuery,
    now,
  );
  assert.deepEqual(result, {
    metric: "new_members",
    count: 1289,
    scope: "club",
    from: "2026-03-29",
    to: "2026-03-29",
  });
});

test("Collaborator counts isolate financial records by actor, timestamp and status", async () => {
  for (const metric of ["completed_orders", "cancelled_orders", "membership_receipts"]) {
    const receipt = metric === "membership_receipts";
    const result = await voiceActivitySummary(
      {
        ...options,
        access: { ...access, role: "collaborator", permissions: ["view_reports"] },
        fetch: async (input) => {
          const { searchParams } = new URL(String(input));
          assert.equal(searchParams.get("club_id"), "eq." + clubId);
          assert.equal(searchParams.get(receipt ? "recorded_by" : "created_by"), "eq." + actor);
          assert.equal(searchParams.getAll(receipt ? "recorded_at" : "created_at").length, 2);
          assert.equal(searchParams.get("status"), receipt ? null : "eq." + metric.split("_")[0]);
          return new Response(null, { headers: { "content-range": "*/0" } });
        },
      },
      { metric, last_days: 7 },
      now,
    );
    assert.equal(result.scope, "own");
    assert.equal(result.count, 0);
  }
});

test("No guessed totals on missing authorization, scope injection, partial reads or malformed periods", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return new Response(null);
  };
  for (const invalid of [
    { ...memberQuery, club_id: "other" },
    { ...memberQuery, actor },
    { ...memberQuery, last_days: 0 },
    { metric: "salaries", last_days: 1 },
    { metric: "new_members", from: "2026-01-01" },
  ])
    await assert.rejects(voiceActivitySummary({ ...options, fetch: fetcher }, invalid, now));
  for (const unauthorized of [
    { ...access, permissions: [] },
    { ...access, clubId: null },
    { ...access, status: "suspended" as const },
  ])
    await assert.rejects(
      voiceActivitySummary({ ...options, access: unauthorized, fetch: fetcher }, memberQuery, now),
      /FORBIDDEN/,
    );
  assert.equal(calls, 0);
  for (const response of [
    new Response(null),
    new Response(null, { status: 503 }),
    new Response(null, { headers: { "content-range": "0-1/*" } }),
  ])
    await assert.rejects(
      voiceActivitySummary({ ...options, fetch: async () => response }, memberQuery, now),
      /UNAVAILABLE/,
    );
});

test("Technical stock read failures and a verified permission denial have distinct feedback", async () => {
  for (const code of [400, 403]) {
    const reason = await voiceInspect(
      {
        ...options,
        walletEnabled: false,
        fetch: async () =>
          Response.json(
            {
              code: code === 403 ? "42501" : "XX000",
              message: "PRIVATE",
            },
            { status: code },
          ),
      },
      { kind: "stock_locations", id: actor },
    ).then(
      () => assert.fail("Unexpected successful stock read"),
      (error) => gervisReadFailure(error, "VOICE_READ_UNAVAILABLE"),
    );
    assert.equal(reason.reason, code === 403 ? "permission" : undefined);
    assert(!JSON.stringify(reason).includes("PRIVATE"));
  }
});

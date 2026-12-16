import test from "node:test";
import assert from "node:assert/strict";
import {
  bindVoiceProject,
  configuredProject,
  voiceDatabaseAllowed,
} from "../src/lib/voice/project.server.ts";
import { pilotReadiness } from "../src/lib/voice/readiness.server.ts";
import { deepgramAppSocket } from "../src/lib/deepgram-app-gateway.ts";
const ref = "abcdefghijklmnopqrst",
  url = "https://" + ref + ".supabase.co",
  origin = new URL("https://club.example.test");
const fixture = {
  SNOOP_SUPABASE_PROJECT_REF: ref,
  SUPABASE_URL: url,
  SUPABASE_PUBLISHABLE_KEY: "fixture",
  SUPABASE_SERVICE_ROLE_KEY: "fixture",
  SNOOP_DEEPGRAM_PILOT_ENABLED: "true",
  SNOOP_DEEPGRAM_PILOT_USER_ID: "u",
  SNOOP_DEEPGRAM_PILOT_CLUB_ID: "c",
  GERVIS_SNOOP_EXPERIMENTAL: "true",
  SNOOP_GERVIS_ORIGIN: origin.origin,
  DEEPGRAM_API_KEY: "fixture",
};
test("project pin is exact, HTTPS and isolated across concurrent worker requests", async () => {
  assert.equal(configuredProject(fixture), ref);
  for (const bad of [
    url + "/",
    url + "@example.org",
    url + ".invalid",
    url + "?x",
    url.replace("https:", "http:"),
    url + ":443",
  ])
    assert.ok(!voiceDatabaseAllowed(bad, ref));
  for (const value of ["", "http://example.test", "abc", ref.toUpperCase()])
    assert.equal(configuredProject({ SNOOP_SUPABASE_PROJECT_REF: value }), "");
  await Promise.all(
    [ref, ref.split("").reverse().join("")].map((p) =>
      bindVoiceProject(p, async () => {
        await Promise.resolve();
        assert.equal(voiceDatabaseAllowed(url), p === ref);
      })(),
    ),
  );
  assert.ok(!voiceDatabaseAllowed(url));
});
test("pilot reports a specific blocker without opening audio or a provider session", async () => {
  assert.equal(pilotReadiness(origin, fixture, "u", "c"), "ready");
  for (const [field, expected] of Object.entries({
    SNOOP_DEEPGRAM_PILOT_ENABLED: "disabled",
    GERVIS_SNOOP_EXPERIMENTAL: "disabled",
    SNOOP_DEEPGRAM_PILOT_CLUB_ID: "account",
    SNOOP_DEEPGRAM_PILOT_USER_ID: "account",
    DEEPGRAM_API_KEY: "provider",
    SUPABASE_SERVICE_ROLE_KEY: "meter",
    SUPABASE_URL: "database",
    SNOOP_SUPABASE_PROJECT_REF: "database",
    SNOOP_GERVIS_ORIGIN: "origin",
  }))
    assert.equal(pilotReadiness(origin, { ...fixture, [field]: "" }, "u", "c"), expected, field);
  const response = await deepgramAppSocket(
    new Request("https://other.invalid/api/snoop-deepgram/socket", {
      headers: { origin: "https://other.invalid", upgrade: "websocket" },
    }),
    fixture,
  );
  assert.equal(response?.status, 403);
});

import { connectionNotice, providerRejection } from "../src/lib/voice/connection-result.ts";
import { voiceCopy } from "../src/lib/gervis-snoop/voice-copy.ts";
import { gatewayEvent } from "../src/lib/voice/gateway-events.ts";
test("rate limit, provider credential and budget failures cannot become operator permission failures", () => {
  const inputs = [
    [401, "providerKey"],
    [402, "providerCredit"],
    [403, "providerKey"],
    [429, "providerRate"],
    [500, "providerDown"],
  ] as const;
  for (const [status, label] of inputs) {
    const key = connectionNotice(providerRejection(status));
    assert.equal(key, label);
    for (const lang of ["it", "es", "en"] as const) assert(voiceCopy(lang, key).length > 4);
  }
  assert.equal(connectionNotice("AUTH_FORBIDDEN"), "PERMISSION_DENIED");
  assert.equal(connectionNotice("AUTH_FAILED"), "expired");
  assert.equal(connectionNotice("VOICE_USAGE_INVALID"), "meter");
  assert.equal(connectionNotice("VOICE_BUDGET_EXHAUSTED"), "clubBudget");
  assert.equal(connectionNotice("SESSION_LIMIT"), "sessionBusy");
});
test("the browser rejects mixed units, invalid periods and fabricated values in analytics messages", () => {
  const summary = {
    metric: "sales",
    euros: "20.00",
    from: "2026-03-01",
    to: "2026-03-31",
    scope: "club",
  };
  const accepts = (extra: object) =>
    gatewayEvent.safeParse({
      type: "AppAnalyticsResult",
      turn: 5,
      summary: { ...summary, ...extra },
    }).success;
  assert(accepts({}));
  assert(accepts({ comparison: { from: "2026-02-01", to: "2026-02-28", change_percent: null } }));
  for (const bad of [
    { count: 2 },
    { metric: "new_members" },
    { euros: 2000 },
    { euros: "20.000" },
    { from: "2026-02-29" },
    { metric: "fake" },
    { scope: "another_club" },
  ])
    assert(!accepts(bad));
});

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

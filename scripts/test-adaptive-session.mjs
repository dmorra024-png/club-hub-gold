import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fromJSON } from "seroval";
import { processTurn } from "../src/lib/adaptive/turn.server.ts";
import { uid } from "../tests/helpers/separation-db.mjs";
// Synthetic HTTP auth + metering transport. The planner, gateway, router, live form,
// validation, application ports and React field values are the app’s actual code.
// Never allow external inference, even if credentials exist outside this test.
process.env.AI_EXTERNAL_PROCESSING_ENABLED = "false";
const source = ".sandbox/preview/.output/server/_ssr/";
const functions = new Map();
for (const file of readdirSync(source).filter((f) => f.endsWith(".mjs"))) {
  for (const m of readFileSync(source + file, "utf8").matchAll(
    /id:\s*["']([a-f0-9]{64})["'],\s*name:\s*["'](\w+)["']/g,
  ))
    functions.set(m[1], m[2]);
}
const userId = uid(1),
  clubId = uid(101);
const context = {
  userId,
  clubId,
  supabase: {
    rpc: async () => ({
      data: {
        role: "admin",
        clubId,
        status: "active",
        permissions: ["manage_products", "manage_members", "use_cash", "view_reports"],
      },
      error: null,
    }),
  },
};
const origin = "https://synthetic.invalid";
const results = [];
for (const mode of ["local", "F", "S"]) {
  const env = {
    SNOOP_ADAPTIVE_ORIGIN: origin,
    SNOOP_ADAPTIVE_CLUBS: JSON.stringify([{ club: clubId, users: [userId], mode }]),
    SNOOP_ADAPTIVE_BOUNDS: JSON.stringify({
      turn: 10,
      web: null,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    }),
    SNOOP_SUPABASE_PROJECT_REF: "aaaaaaaaaaaaaaaaaaaa",
    SUPABASE_URL: "https://aaaaaaaaaaaaaaaaaaaa.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "isolated",
  };
  const meter = {
    rpc: async (name, args) => {
      if (name === "snoop_ai_settle") return { data: true, error: null };
      assert.equal(args.p_kind, "worker");
      return {
        data: { allowed: true, mode, maximum: args.p_max, requestId: args.p_id },
        error: null,
      };
    },
  };
  const base = "http://127.0.0.1:3000";
  for (const [browserType, profile, width, height] of [
    [chromium, "desktop", 1360, 890],
    [webkit, "iPhone", 390, 844],
    [chromium, "Android", 360, 780],
  ]) {
    const browser = await browserType.launch(
      browserType === chromium && existsSync("/usr/bin/chromium")
        ? { executablePath: "/usr/bin/chromium", args: ["--no-sandbox"] }
        : {},
    );
    const page = await browser.newPage({
      locale: "it-IT",
      viewport: { width, height },
      isMobile: width < 600,
      hasTouch: width < 600,
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(7500);
    const writes = [],
      external = [];
    page.on("pageerror", (err) => console.log("error", err.message));
    let routed = 0;
    await page.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.origin !== base) {
        external.push(u.origin);
        return route.abort();
      }
      if (req.method() !== "GET" && /members$|save_|register_|confirm_|checkout/.test(u.pathname))
        writes.push(u.pathname);
      if (mode !== "local" && u.pathname.includes("_serverFn")) {
        const name = functions.get(u.pathname.split("/").pop());
        if (name === "deepgramPilotStatus")
          return route.fulfill({
            json: {
              result: {
                enabled: true,
                unavailable: false,
                engine: "adaptive",
                mode,
                glossary: false,
                reason: "ready",
              },
              context: {},
            },
          });
        if (name === "adaptiveTurn") {
          const input = fromJSON(JSON.parse(req.postData())).data;
          const request = Object.assign(
            new Request(origin + "/turn", {
              method: "POST",
              headers: { origin, authorization: "Bearer synthetic" },
            }),
            { runtime: { cloudflare: { env } } },
          );
          const response = await processTurn(input, request, context, meter);
          assert.equal(response.localOnly, undefined);
          routed++;
          return route.fulfill({ json: { result: JSON.stringify(response), context: {} } });
        }
      }
      return route.continue();
    });
    try {
      await page.goto(base, { waitUntil: "domcontentloaded" });
      await page.locator("button.premium-dock-voice").click();
      if (
        mode === "local" &&
        profile !== "Android" &&
        process.env.SNOOP_VERIFY_SPEECH_CACHE === "1"
      ) {
        await page.locator("[data-prepare-speech]").click();
        await page.locator(".snoop-voice-start input[type=checkbox]").waitFor({ timeout: 60000 });
        const cached = await page.evaluate(
          async () =>
            (await (await caches.open("snoop-translator-public-models-v1")).keys()).length,
        );
        assert.equal(cached, 10);
        assert.deepEqual(external, []);
        console.log(profile, "Verified optional local speech cache", cached);
      }
      const question = page.locator(".snoop-question input");
      const answer = page.locator(".gervis-last-heard");
      const times = [];
      async function say(text) {
        await question.fill(text);
        const start = performance.now();
        await question.press("Enter");
        await answer.waitFor();
        await page.waitForTimeout(35);
        times.push(Math.round(performance.now() - start));
        console.log(profile, text, (await answer.innerText()).slice(0, 120), times.at(-1));
      }
      const input = (field) => page.locator('[data-voice-field="' + field + '"]').first();
      await say("Come ti chiami?");
      assert.match(await answer.innerText(), /Snoop/i);
      await say("Aprimi un nuovo socio");
      await input("first_name").waitFor();
      await say("Si chiama Mario Rossi");
      assert.equal(await input("first_name").inputValue(), "Mario");
      assert.equal(await input("last_name").inputValue(), "Rossi");
      await say("No, il cognome è Rossetti");
      assert.equal(await input("last_name").inputValue(), "Rossetti");
      await say("È nato il 14 maggio del 1990");
      assert.equal(await input("birth_date").inputValue(), "1990-05-14");
      await say("Vive a Palma");
      assert.equal(await input("city").inputValue(), "Palma");
      await say("Che altro manca?");
      assert.doesNotMatch(await answer.innerText(), /nome|cognome|nascita|città/i);
      assert.doesNotMatch(await answer.innerText(), /_/);
      const panel = page.locator(".snoop-adaptive");
      assert.ok((await panel.boundingBox()).height < 220);
      await page.screenshot({ path: ".sandbox/adaptive-" + profile + "-form.png" });
      await panel.locator("[aria-expanded=false]").first().click();
      await panel.locator(".snoop-voice-start").waitFor();
      await panel.locator(".gervis-actions [aria-expanded=true]").click();
      await say("Háblame en castellano");
      await say("Switch to English");
      assert.equal(await input("last_name").inputValue(), "Rossetti");
      await input("last_name").fill("Manual");
      await say("Il cognome è Russo");
      assert.equal(await input("last_name").inputValue(), "Manual");
      assert.equal(await input("first_name").inputValue(), "Mario");
      assert.equal(await input("city").inputValue(), "Palma");
      await say("Apri la cassa");
      assert.equal(await input("first_name").inputValue(), "Mario");
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
        true,
      );
      assert.deepEqual(writes, []);
      assert.equal(routed, mode === "local" ? 0 : times.length);
      results.push({ mode, profile, times, routed, writes });
      console.log({ mode, profile, times, external: [...new Set(external)], writes });
      await page.screenshot({ path: ".sandbox/adaptive-" + profile + ".png" });
    } catch (e) {
      await page.screenshot({ path: ".sandbox/adaptive-failed.png" });
      console.log(page.url(), (await page.locator("body").innerText()).slice(-660));
      throw e;
    } finally {
      await browser.close();
    }
  }
}
const { writeFileSync } = await import("node:fs");
writeFileSync(".sandbox/adaptive-browser.json", JSON.stringify(results));

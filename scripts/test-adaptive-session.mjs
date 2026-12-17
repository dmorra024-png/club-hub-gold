import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
  await page.route("**/*", (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (u.origin !== base) {
      external.push(u.origin);
      return route.abort();
    }
    if (req.method() !== "GET" && /members$|save_|register_|confirm_|checkout/.test(u.pathname))
      writes.push(u.pathname);
    return route.continue();
  });
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator("button.premium-dock-voice").click();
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
    console.log({ profile, times, external: [...new Set(external)], writes });
    await page.screenshot({ path: ".sandbox/adaptive-" + profile + ".png" });
  } catch (e) {
    await page.screenshot({ path: ".sandbox/adaptive-failed.png" });
    console.log(page.url(), (await page.locator("body").innerText()).slice(-660));
    throw e;
  } finally {
    await browser.close();
  }
}

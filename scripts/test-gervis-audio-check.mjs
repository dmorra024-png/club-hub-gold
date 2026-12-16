import { chromium, devices } from "playwright-core";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
// Test only the local isolated build. A browser route preserves the target origin
// and actual Permissions Policy without sending media to the Internet.
const local = "http://127.0.0.1:3000";
const headers = (await fetch(local)).headers;
const origin = headers.get("permissions-policy")?.match(/microphone=\("(https:\/\/[^"]+)"\)/)?.[1];
assert(origin && new URL(origin).origin === origin);
assert.equal((await fetch(local + "/api/snoop-deepgram/socket")).status, 404);
assert.equal(
  (await fetch(local + "/socio-demo")).headers.get("permissions-policy"),
  "microphone=(), camera=()",
);
assert.equal((await fetch(local + "/translator-engine.worker.js")).status, 200);
await mkdir(".sandbox/deepgram", { recursive: true });
const browser = await chromium.launch({
  executablePath: existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--no-sandbox"],
});
try {
  const ctx = await browser.newContext({ ...devices["Pixel 7"], serviceWorkers: "block" });
  const blocked = [];
  const uploads = [];
  await ctx.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) {
      blocked.push(url.origin);
      return route.abort();
    }
    if (req.postDataBuffer()?.length > 2500) uploads.push(url.pathname);
    const response = await route.fetch({ url: local + url.pathname + url.search, maxRedirects: 0 });
    await route.fulfill({ response });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(14000);
  page.on("pageerror", (error) => console.error(error.name, error.message.slice(0, 120)));
  await page.goto(origin + "/?gervis=audio");
  const check = page.getByRole("region", { name: "Diagnostica audio GERVIS" });
  await check.waitFor().catch(async (err) => {
    console.error((await page.locator("body").innerText()).slice(0, 420));
    throw err;
  });
  assert.equal(await page.evaluate(() => document.featurePolicy.allowsFeature("microphone")), true);
  await check.getByRole("button", { name: "Prova microfono" }).click();
  await check.getByText("Ferma", { exact: true }).waitFor();
  const audio = check.locator("audio");
  await audio.waitFor();
  assert.match(await audio.getAttribute("src"), /^blob:/);
  await page.screenshot({ path: ".sandbox/deepgram/audio-check.png" });
  await audio.evaluate((a) => a.play());
  await page.waitForFunction(() => document.querySelector("audio")?.currentTime > 0.15);
  await check.getByRole("button", { name: "Chiudi e cancella audio" }).click();
  await check.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Traductor", exact: true }).click();
  await page.getByRole("button", { name: "Preparar idiomas" }).waitFor();
  // Separate, explicitly simulated worker. Verify the real UI pauses on an uncertain
  // language and uses the same audio once, only after the user picks a source.
  await ctx.route("**/translator-engine.worker.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
        let first = null;
        self.onmessage = ({ data: { id, type, forced, audio, text } }) => {
          if (type === "prepare") return postMessage({ id, type: "result" });
          if (type === "translate_text" && text === "Buenos días") {
            return postMessage({ id, type: "result", value: {source:"es",target:"en",original:text,translated:"Good morning"} });
          }
          if (type === "translate" && !forced && !first && audio.some(v => v !== 0)) {
            first = audio;
            return postMessage({id, type:"error",code:"LANGUAGE_UNCERTAIN"});
          }
          if (forced === "es" && first && first.length === audio.length && first.every((v,i)=> v === audio[i])) {
            first = null;
            return postMessage({id,type:"result",value:{source:"es",target:"en",original:"Buenas tardes",translated:"Good afternoon"}});
          }
          postMessage({id,type:"error",code:"WRONG_REPLAY"});
        };
      `,
    }),
  );
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext();
      await ac.resume();
      const out = ac.createMediaStreamDestination(),
        tone = ac.createOscillator();
      tone.connect(out);
      tone.start(ac.currentTime + 0.2);
      tone.stop(ac.currentTime + 1);
      window.syntheticTranslator = { ac, track: out.stream.getAudioTracks()[0] };
      return out.stream;
    };
  });
  const panel = page.locator(".snoop-translator-v2");
  await panel.getByRole("checkbox").check();
  await panel.getByRole("button", { name: "Preparar idiomas" }).click();
  await panel.getByRole("button", { name: "Iniciar conversación" }).click();
  const choice = panel.getByRole("group", { name: "Última frase" });
  await choice.waitFor();
  assert.equal(await page.evaluate(() => window.syntheticTranslator.track.enabled), false);
  await choice.getByRole("button", { name: "Español" }).click();
  await panel.getByText("Good afternoon", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.syntheticTranslator.track.enabled), true);
  await panel.getByRole("button", { name: "Corregir" }).click();
  await panel.getByRole("textbox", { name: "Corregir texto original" }).fill("Buenos días");
  await panel.getByRole("button", { name: "Traducir", exact: true }).click();
  await panel.getByText("Good morning", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Cerrar traductor" }).click();
  assert.equal(await page.evaluate(() => window.syntheticTranslator.track.readyState), "ended");
  await page.evaluate(() => window.syntheticTranslator.ac.close());
  console.log(
    "PASS simulated local worker: uncertainty pauses capture, operator selection reuses the same samples once, correction and track release",
  );
  assert.deepEqual(blocked, []);
  assert.deepEqual(uploads, []);
  console.log(
    "PASS isolated origin replay: Chromium synthetic microphone, MediaRecorder, local playback, dismissal, translator, no large POST or external request",
  );
} finally {
  await browser.close();
}

// Standalone synthetic browser integration. Run after prepare-adaptive-audio.mjs.
// No application credentials, external egress, live microphone or paid model.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { build } from "esbuild";

const app = (
  await build({
    stdin: {
      contents: `
import {createRoot} from "react-dom/client";
import {AdaptiveVoice} from "./src/components/AdaptiveVoice";
import {translatorHandoff} from "./src/lib/translator/handoff";
window.calls=[];
window.errors=[];
window.handoff=translatorHandoff;
translatorHandoff.attach("test",()=>true);
let speaker;
Object.defineProperty(window,"speechSynthesis",{value:{
 getVoices:()=>[{lang:"it-IT",localService:true},{lang:"it-IT",localService:false}],
 speak:utterance=>{speaker=utterance;window.tts=(window.tts||0)+1;},
 cancel:()=>{window.cancelled=true;}
}});
Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class {constructor(text){this.text=text;}}});
Object.defineProperty(navigator,"mediaDevices",{value:{ getUserMedia:async opts=>{
 window.constraints=opts;
 const ctx=window.testAudio=new AudioContext();
 const dest=window.dest=ctx.createMediaStreamDestination();
 await ctx.resume();
 window.track=dest.stream.getAudioTracks()[0];
 return dest.stream;
}}});
window.play=async file=>{
 const ctx=window.testAudio;
 const sample=await ctx.decodeAudioData(await (await fetch("/"+file)).arrayBuffer());
 const source=ctx.createBufferSource();
 source.buffer=sample;source.connect(window.dest);
 return new Promise(resolve=>{source.onended=()=>resolve();source.start();});
};
const root=createRoot(document.querySelector("#root"));
window.render=owner=>root.render(<AdaptiveVoice scope={owner} language="it" offlineOnly={owner==="second"} onClose={()=>window.closedVoice=true}
 onPhase={phase=>window.phase=phase}
 onTurn={async input=>{
   window.calls.push(input);
   if(input.text==="errore")throw Error("transport");
   return {reply:"Risposta di prova",language:"it",silent:!!input.text,links:["javascript:alert(1)","https://example.test/public"]};
 }}/>);
window.render("first");
`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    tsconfig: "tsconfig.json",
    jsx: "automatic",
    platform: "browser",
    bundle: true,
    write: false,
    outdir: "staged",
    define: { "process.env.NODE_ENV": JSON.stringify("production"), "import.meta.env": "{}" },
  })
).outputFiles;
const files = new Map();
for (const f of app) files.set(f.path.endsWith(".js") ? "/ui.js" : "/ui.css", f.contents);
files.set(
  "/",
  Buffer.from(
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/ui.css"><style>body{background:#15233c;margin:0}button,input{font:inherit}</style><main class="premium-shell"><input aria-label="Outside" value="bozza sintetica"></main><div id="root"></div><script src="/ui.js"></script>',
  ),
);
for (const key of [
  "adaptive-vad.worker.js",
  "adaptive-asr.worker.js",
  "adaptive-capture.worklet.js",
  ...[
    "silero_vad_v6.onnx",
    "ort.wasm.min.mjs",
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.wasm",
  ].map((file) => "translator-runtime/speech-v6/" + file),
])
  files.set("/" + key, readFileSync("public/" + key));
for (const [name, source] of Object.entries({
  voice: "flite=text='Open the members page please':voice=slt",
  clink: "sine=frequency=3150:duration=0.1",
  room: "anoisesrc=duration=1:color=pink:amplitude=0.15:seed=1",
  notes: "aevalsrc='0.1*sin(440*2*PI*t)+0.08*sin(523*2*PI*t)+0.1*sin(660*2*PI*t)':d=1",
})) {
  files.set(
    "/" + name + ".wav",
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      source,
      "-ar",
      "16000",
      "-ac",
      "1",
      "-f",
      "wav",
      "pipe:1",
    ]),
  );
}
// Optional local model directory from Xenova/whisper-base revision
// 64da57285918e20ea79ea5c88eed7197933abaa8, preserving the onnx/ subfolder.
const ASR = process.env.SNOOP_TEST_WHISPER;
const recognition = process.argv.includes("--recognition");
if (recognition && !ASR) throw Error("Specify SNOOP_TEST_WHISPER with the extracted model assets");
const cases = [];
if (recognition)
  for (const [lang, prompt] of [
    ["it", "Apri la pagina dei soci"],
    ["es", "Abre la página de los socios"],
    ["en", "Open the members page"],
    ["it", "Mostrami gli incassi di ieri"],
    ["es", "Muéstrame los ingresos de ayer"],
    ["en", "Show me yesterday's income"],
  ]) {
    const speech = execFileSync("espeak-ng", ["--stdout", "-v", lang, "-s", "150", prompt]);
    const pcm = execFileSync(
      "ffmpeg",
      ["-loglevel", "error", "-i", "pipe:0", "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1"],
      { input: speech },
    );
    const values = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
    const rms = Math.sqrt(values.reduce((acc, x) => acc + x * x, 0) / values.length);
    for (const snr of [null, 10]) {
      const file = "/speech-" + cases.length + ".pcm";
      const audio = values.slice();
      let seed = 829;
      if (snr)
        for (let i = 0; i < audio.length; i++) {
          seed = (seed * 16807) % 2147483647;
          audio[i] += (((seed / 2147483647) * 2 - 1) * Math.sqrt(3) * rms) / Math.pow(10, snr / 20);
        }
      files.set(file, Buffer.from(audio.buffer));
      cases.push({ lang, prompt, snr, file });
    }
  }
const modelFiles = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer_config.json",
  "tokenizer.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];
const runtimeFiles = [
  "transformers.min.js",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
];
if (ASR) {
  for (const file of modelFiles) files.set("/model/" + file, readFileSync(ASR + "/" + file));
  for (const file of runtimeFiles)
    files.set("/translator-runtime/" + file, readFileSync("public/translator-runtime/" + file));
}
const server = createServer((req, res) => {
  const bytes = files.get(req.url);
  if (!bytes) {
    res.writeHead(404);
    res.end();
    return;
  }
  const type = req.url.endsWith(".wasm")
    ? "application/wasm"
    : req.url.endsWith(".js") || req.url.endsWith(".mjs")
      ? "text/javascript"
      : req.url.endsWith(".css")
        ? "text/css"
        : req.url.endsWith(".wav")
          ? "audio/wav"
          : req.url === "/"
            ? "text/html"
            : "application/octet-stream";
  res.writeHead(200, { "content-type": type });
  res.end(bytes);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
try {
  for (const [browserType, profile, width, height] of [
    [chromium, "desktop", 1366, 768],
    [webkit, "iPhone", 390, 844],
    [chromium, "Samsung", 360, 780],
    [chromium, "Pixel", 412, 915],
    [webkit, "iPad", 820, 1180],
  ]) {
    if (recognition && profile !== "desktop") continue;
    const browser = await browserType.launch(
      browserType === chromium
        ? {
            args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
            executablePath: existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined,
          }
        : {},
    );
    try {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: width < 1000,
        hasTouch: width < 1000,
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => {
        if (m.type() === "error") console.error(m.text());
      });
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      await page.goto(origin);
      if (ASR && profile === "desktop") {
        await page.evaluate(
          async ({ modelFiles, runtimeFiles }) => {
            const cache = await caches.open("snoop-translator-public-models-v1");
            for (const file of modelFiles)
              await cache.put(
                "https://huggingface.co/Xenova/whisper-base/resolve/main/" + file,
                await fetch("/model/" + file),
              );
            for (const file of runtimeFiles)
              await cache.put(
                "/translator-runtime/" + file,
                await fetch("/translator-runtime/" + file),
              );
          },
          { modelFiles, runtimeFiles },
        );
      }
      if (recognition) {
        const load = await page.evaluate(async () => {
          const t = performance.now();
          const worker = (window.asr = new Worker("/adaptive-asr.worker.js", { type: "module" }));
          await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) =>
              data.ready ? resolve() : reject(Error("ASR initialization"));
            worker.onerror = () => reject(Error("ASR unavailable"));
            setTimeout(() => reject(Error("ASR timeout")), 60000);
          });
          return performance.now() - t;
        });
        console.log("Whisper-base q8 cold load (ms)", load);
        const measurements = [];
        for (const c of cases) {
          const result = await page.evaluate(async (c) => {
            const samples = new Float32Array(await (await fetch(c.file)).arrayBuffer());
            const started = performance.now();
            const text = await new Promise((resolve, reject) => {
              window.asr.onmessage = ({ data }) => resolve(data.text ?? "");
              window.asr.onerror = () => reject(Error("ASR failed"));
              setTimeout(() => reject(Error("ASR timeout")), 30000);
              // Same Italian session prior across language changes.
              window.asr.postMessage({ samples, language: "it" }, [samples.buffer]);
            });
            return { text, ms: Math.round(performance.now() - started) };
          }, c);
          const normalize = (s) =>
            s
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, " ")
              .trim();
          const row = { ...c, ...result, exact: normalize(result.text) === normalize(c.prompt) };
          measurements.push(row);
          console.log(JSON.stringify(row));
        }
        const sorted = measurements.map((m) => m.ms).sort((a, b) => a - b);
        console.log(
          "ASR only, synthetic espeak-ng",
          JSON.stringify({
            cleanExact: measurements.filter((m) => !m.snr && m.exact).length,
            noisyExact: measurements.filter((m) => m.snr && m.exact).length,
            count: measurements.length,
            medianMs: (sorted[5] + sorted[6]) / 2,
            p95Ms: sorted[11],
          }),
        );
        continue;
      }
      await page.waitForTimeout(150);
      await page.evaluate(() => window.dispatchEvent(new Event("snoop:voice-toggle")));
      const dock = page.locator(".snoop-adaptive");
      const question = page.locator(".snoop-question input");
      await question.fill("esempio sintetico");
      await question.press("Enter");
      await dock.getByText("Risposta di prova").waitFor();
      assert.equal(await dock.locator("a").count(), 1);
      await question.fill("errore");
      await question.press("Enter");
      await dock.getByRole("alert").waitFor();
      assert.equal(await page.evaluate(() => window.calls.length), 2);
      if (ASR && profile === "desktop") await dock.getByLabel("Trascrivi sul dispositivo").check();
      await dock.locator("input[type=checkbox]").last().check();
      await dock.getByText("Avvia voce").click();
      await page.waitForFunction(
        () => window.phase === "recording" || document.querySelector("[data-phase=error]"),
        null,
        { timeout: 13000 },
      );
      assert.equal(
        await page.evaluate(() => window.phase),
        "recording",
        profile + ": " + (await dock.innerText()) + " " + errors.join(),
      );
      assert.equal(await page.evaluate(() => window.constraints.audio.echoCancellation), true);
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector(".snoop-adaptive").getBoundingClientRect().bottom <=
            document.querySelector(".premium-shell input").getBoundingClientRect().top,
        ),
      );
      if (ASR && profile === "desktop") {
        await page.evaluate(() => window.play("voice.wav"));
        await page.waitForFunction(
          () => window.calls.length === 3 || document.querySelector("[role=alert]") != null,
          null,
          { timeout: 35000 },
        );
        const recognized = await question.inputValue();
        assert.equal(await page.evaluate(() => window.calls.length), 2);
        console.log("Local Whisper-base q8 synthetic transcript", recognized);
        await question.press("Enter");
        await dock.getByText("Risposta di prova").waitFor();
        assert.equal(await page.evaluate(() => window.calls[2]?.text), recognized);
        assert.equal(await page.evaluate(() => window.calls[2]?.audio), undefined);
        assert.match(recognized ?? "", /members/i);
      }
      if (profile === "Samsung" || profile === "iPhone") {
        for (const file of ["room.wav", "notes.wav", "clink.wav"])
          await page.evaluate((f) => window.play(f), file);
        await page.waitForTimeout(900);
        assert.equal(await page.evaluate(() => window.calls.length), 2);
        await page.evaluate(() => window.play("voice.wav"));
        await page.waitForTimeout(1600);
        assert.equal(
          await page.evaluate(() => window.calls.length),
          3,
          profile + ": " + (await dock.innerText()) + " " + errors.join(),
        );
        const wav = Buffer.from(await page.evaluate(() => window.calls[2].audio), "base64");
        assert.equal(wav.readUInt32LE(24), 16000);
        assert.equal(wav.readUInt32LE(40), wav.length - 44);
        assert.equal(await page.evaluate(() => window.tts), 1);
        await dock.getByLabel("Interrompi").click();
        assert.equal(await page.evaluate(() => window.cancelled), true);
        await page.evaluate(() => window.play("voice.wav"));
        await page.waitForTimeout(1600);
        assert.equal(await page.evaluate(() => window.calls.length), 4);
      }
      await page.evaluate(() => window.handoff.open("test", undefined, (f) => f()));
      await dock.waitFor({ state: "detached" });
      assert.equal(await page.evaluate(() => window.track.readyState), "ended");
      await page.evaluate(() => window.handoff.close(window.handoff.snapshot()));
      await dock.waitFor();
      assert.equal(await page.evaluate(() => window.phase), "idle");
      assert.equal(await page.locator(".premium-shell input").inputValue(), "bozza sintetica");
      await page.evaluate(() => window.render("second"));
      await dock.waitFor({ state: "detached" });
      await page.evaluate(() => window.dispatchEvent(new Event("snoop:voice-toggle")));
      await dock.waitFor();
      if (!(ASR && profile === "desktop")) {
        assert.equal(await dock.getByText("Avvia voce").count(), 0);
        await dock.getByText(/prepara i modelli/).waitFor();
      }
      assert.equal(await question.inputValue(), "");
      await question.fill("richiesta locale");
      await question.press("Enter");
      await dock.getByText("Risposta di prova").waitFor();
      assert.equal(await page.evaluate(() => window.calls.at(-1).localOnly), true);
      await dock.getByLabel("Chiudi assistente").click();
      assert.equal(await page.evaluate(() => window.closedVoice), true);
      assert.deepEqual(errors, []);
      console.log(
        profile,
        browserType.name(),
        "PASS",
        profile === "Samsung" || profile === "iPhone"
          ? "synthetic speech + noise → Silero v6 → 2 WAV, TTS simulated"
          : "startup + manual input + handoff",
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}

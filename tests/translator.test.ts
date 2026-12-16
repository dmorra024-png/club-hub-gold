import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {directions,localVoice,otherLanguage,resample16k} from "../src/lib/translator/protocol.ts";
test("Language pairs use bounded bidirectional routes",()=>{
 assert.deepEqual(directions("es","en"),["es-en","en-es"]);
 assert.deepEqual(directions("es","de"),["es-en","en-de","de-en","en-es"]);
 assert.equal(otherLanguage("de","es","de"),"es");
 assert.throws(()=>otherLanguage("fr","es","de"));
 assert.throws(()=>directions("es","es"));
});
test("No remote TTS fallback; downsample PCM without sending it anywhere",()=>{
 const voices=[{lang:"es-ES",localService:false},{lang:"es-MX",localService:true}] as SpeechSynthesisVoice[];
 assert.equal(localVoice(voices,"es"),voices[1]);assert.equal(localVoice(voices,"en"),null);
 assert.deepEqual([...resample16k(new Float32Array([1,1,1,0,0,0]),48000)],[1,0]);
});
test("Translator is isolated and gated; dock keeps original four actions",()=>{
 const layout=readFileSync("src/components/SnoopLayout.tsx","utf8");
 assert.match(layout,/VITE_SNOOP_TRANSLATOR_PREVIEW !== "false"/);
 assert.match(layout,/translatorEnabled&&!loading&&!accessError&&access.status==="active"&&!!access.clubId/);
 assert.match(layout,/translatorAvailable&&translatorOpen&&<Suspense/);
 assert.match(layout,/disabled=\{voicePhase!=="idle"\}/);
 assert.match(layout,/kind="home"/);assert.match(layout,/kind="qr"/);assert.match(layout,/kind="jarvis"/);assert.match(layout,/kind="profile"/);assert.match(layout,/kind="translator"/);
 const worker=readFileSync("public/translator-engine.worker.js","utf8");
 assert.match(worker,/if\(!preparing\)throw Error\("OFFLINE_MODEL_MISSING"\)/);
 assert.match(worker,/credentials:"omit"/);assert.doesNotMatch(worker,/supabase|deepgram|api\.openai/i);
});

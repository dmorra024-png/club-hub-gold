import test from "node:test";
import assert from "node:assert/strict";
import { AudioGate, audioWav } from "../src/lib/adaptive/audio.ts";
import { localVoice } from "../src/lib/translator/protocol.ts";

const frame = (n: number) => Float32Array.from({ length: 512 }, (_, i) => Math.sin(i * 0.22) * n);
test("PCM16 mono WAV header, signed LE saturating samples and clip bounds", () => {
  const samples = new Float32Array(3200);
  samples.set([-1, 0.5, 2]);
  const bytes = Buffer.from(audioWav(samples), "base64");
  assert.equal(bytes.length, 6444);
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(bytes.readUInt32LE(4), 6436);
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.equal(bytes.readUInt32LE(28), 32000);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(40), 6400);
  assert.deepEqual(
    [44, 46, 48].map((i) => bytes.readInt16LE(i)),
    [-32768, 16384, 32767],
  );
  for (const n of [0, 3199, 240001]) assert.throws(() => audioWav(new Float32Array(n)));
  assert.throws(() => audioWav(new Float32Array(3200).fill(NaN)));
});
test("Synthetic VAD scores · quiet, isolated impact, very loud click and fading tone cannot barge in", () => {
  const g = new AudioGate();
  for (let i = 0; i < 200; i++) {
    const result = g.push(
      i < 20 ? frame(0.12 * 0.95 ** i) : frame(0.3),
      i === 50 || i < 20 ? 0.98 : 0.04,
      true,
      true,
    );
    assert.ok(!result.interrupt && !result.audio);
  }
  const clink = new Float32Array(512);
  clink[128] = 0.95;
  for (let i = 0; i < 15; i++) assert.ok(!g.push(clink, 0.99, true, true).interrupt);
  assert.ok(!g.active);
});
test("Synthetic VAD scores · deliberate interruption requires a modulated onset with AEC", () => {
  for (const aec of [false, true]) {
    const g = new AudioGate();
    let hit = 0;
    for (let i = 1; i <= 12; i++) {
      const r = g.push(frame(i % 2 ? 0.1 : 0.22), 0.98, true, aec);
      if (r.interrupt) hit = i;
    }
    assert.equal(hit, aec ? 8 : 0);
  }
});
test("Synthetic VAD scores · preserve pre-roll, pause and final consonants; emit once", () => {
  const g = new AudioGate();
  let count = 0;
  for (let i = 0; i < 94; i++) {
    const talk = i >= 8 && i < 56 && (i < 16 || i >= 32);
    const r = g.push(frame(talk ? 0.2 : i === 6 ? 0.06 : 0), talk ? 0.96 : 0.01, false, true);
    if (r.audio) {
      count++;
      assert.equal(r.audio.length, (56 + 6) * 512);
      assert.deepEqual(r.audio.slice(6 * 512, 7 * 512), frame(0.06));
    }
  }
  assert.equal(count, 1);
});
test("Synthetic VAD scores · overlong phrase discarded entirely including its tail", () => {
  const g = new AudioGate();
  let count = 0;
  for (let i = 0; i < 730; i++) {
    const r = g.push(frame(i < 700 ? 0.09 : 0), i < 700 ? 0.99 : 0, false, true);
    if (r.limit) count++;
    assert.equal(r.audio, undefined);
  }
  assert.equal(count, 1);
});
test("Local TTS only in active language", () => {
  const voices = [
    { lang: "it-IT", localService: false },
    { lang: "en_US", localService: true },
  ] as SpeechSynthesisVoice[];
  assert.equal(localVoice(voices, "it"), null);
  assert.equal(localVoice(voices, "en"), voices[1]);
});

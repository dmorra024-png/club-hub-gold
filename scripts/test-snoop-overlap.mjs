// Optional local detector check. Requires eSpeak NG + FFmpeg on PATH.
// All PCM is generated locally and discarded in memory. No remote services,
// hardware or assumptions about network/provider response time.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { PcmPlayback, VOICE_OUTPUT_SAMPLE_RATE } from "../src/lib/voice/pcm-playback.ts";
import { ReplyGuard } from "../src/lib/voice/reply-guard.ts";

const recordings = {
  it: "Snoop, fermati un attimo, vorrei cambiare il cognome.",
  es: "Snoop, espera, quiero cambiar la cantidad.",
  en: "Snoop, wait a minute, let's change the language.",
};
const voices = Object.entries(recordings).map(([lang, phrase]) => ({
  lang,
  audio: execFileSync("espeak-ng", ["--stdout", "-v", lang, "-s", "150", phrase]),
}));
function render(wav, rate) {
  const pcm = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", "pipe:0", "-ar", String(rate), "-ac", "1", "-f", "s16le", "pipe:1"],
    { input: wav },
  );
  return pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
}
function schedule(voice) {
  let start;
  const speaker = new PcmPlayback({
    currentTime: 0,
    state: "running",
    createBuffer: (_, size, rate) => ({
      duration: size / rate,
      getChannelData: () => new Float32Array(size),
    }),
    createBufferSource: () => ({
      connect() {},
      disconnect() {},
      stop() {},
      start(at) {
        start = at;
      },
    }),
  });
  speaker.push(voice);
  assert(Number.isFinite(start));
  return { speaker, start };
}
const decisions = [];
let echoes = 0;
const chunk = 4096;
for (const rate of [16000, 24000, 44100, 48000]) {
  const phrases = voices.map(({ audio }) => render(audio, rate));
  for (const [id, input] of phrases.entries()) {
    const { speaker, start } = schedule(render(voices[id].audio, VOICE_OUTPUT_SAMPLE_RATE));
    for (const delay of [0.0182, 0.0584, 0.0945, 0.1576, 0.2018]) {
      const guard = new ReplyGuard(rate, true, speaker);
      for (let i = 0; i + chunk <= input.byteLength; i += chunk) {
        const frame = input.slice(i, i + chunk);
        const pcm = new Int16Array(frame);
        for (let j = 0; j < pcm.length; j++) pcm[j] *= 0.55;
        const now = start + delay + (i + chunk) / (2 * rate);
        if (now > speaker.playUntil) break;
        guard.capture(frame, now, speaker.playUntil, (data) => {
          assert(!new Int16Array(data).some(Boolean), "echo escaped the guard");
        });
        assert(!guard.canInterrupt(now, speaker.playUntil), "echo interrupted playback");
      }
      echoes++;
    }
    // A different speaker also starts with "Snoop". Include a small delayed
    // copy of the active response and a quiet, amplitude-modulated chord.
    const overlay = phrases[(id + 1) % phrases.length];
    const residual = new Int16Array(input);
    const guard = new ReplyGuard(rate, true, speaker);
    let onset, first, decision;
    for (let i = 0; i + chunk <= overlay.byteLength; i += chunk) {
      const frame = overlay.slice(i, i + chunk);
      const samples = new Int16Array(frame);
      for (let j = 0; j < samples.length; j++) {
        const t = (i / 2 + j) / rate;
        const background =
          150 *
          (0.8 + 0.3 * Math.sin(13 * t)) *
          (Math.sin(822 * t) + Math.sin(1035 * t) + Math.sin(1232 * t));
        samples[j] = Math.max(
          -32768,
          Math.min(32767, samples[j] + 0.06 * (residual[i / 2 + j] ?? 0) + background),
        );
      }
      onset ??= frame;
      const duration = (i + chunk) / (2 * rate);
      const now = start + 0.106 + duration;
      guard.capture(frame, now, speaker.playUntil, (data) => {
        if (new Int16Array(data).some(Boolean)) first ??= data;
      });
      if (guard.canInterrupt(now, speaker.playUntil)) {
        decision = duration * 1000;
        break;
      }
    }
    const label = voices[(id + 1) % phrases.length].lang + "/" + rate;
    assert(first === onset, label + " missing onset");
    assert(decision <= 300, label + " detector delay " + decision);
    decisions.push(Math.round(decision));
    speaker.dispose();
  }
}
console.log({
  synthetic: true,
  echoCases: echoes,
  interruptions: decisions.length,
  localAudioWindowMs: [Math.min(...decisions), Math.max(...decisions)],
  microphone: false,
  provider: false,
});

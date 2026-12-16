import { test } from "node:test";
import assert from "node:assert/strict";
import { ReplyGuard } from "../src/lib/voice/reply-guard.ts";
import { CaptureHealth } from "../src/lib/voice/audio-health.ts";
import { PcmPlayback } from "../src/lib/voice/pcm-playback.ts";

const sine = (t: number, hz: number) => Math.sin(2 * Math.PI * hz * t);
const pcm = (rate: number, fn: (t: number, index: number) => number, n = 2048) => {
  const values = new DataView(new ArrayBuffer(n * 2));
  for (let i = 0; i < n; i++) values.setInt16(i * 2, Math.round(32767 * fn(i / rate, i)), true);
  return values.buffer;
};
const createPlayer = () => {
  const clock = {
    currentTime: 0,
    state: "running" as AudioContextState,
    destination: {} as AudioDestinationNode,
    createBuffer: (_channels: number, n: number, rate: number) =>
      ({ duration: n / rate, getChannelData: () => new Float32Array(n) }) as unknown as AudioBuffer,
    createBufferSource: () =>
      ({
        connect() {},
        disconnect() {},
        stop() {},
        start() {},
      }) as unknown as AudioBufferSourceNode,
  };
  return { clock, player: new PcmPlayback(clock) };
};

test("live levels follow the playing sample clock, clip to one and clear on interruption", () => {
  const { clock, player } = createPlayer();
  clock.state = "suspended";
  const samples = pcm(24000, (t) => (t < 0.1 ? 0.05 : t < 0.2 ? 0.9 : 0), 7200);
  player.push(samples.slice(0, 173));
  player.push(samples.slice(173));
  assert.equal(player.level, 0);
  clock.state = "running";
  player.contextChanged();
  assert.equal(player.level, 0); // queued, not playing
  clock.currentTime = 0.08;
  assert.ok(Math.abs(player.level - 0.3) < 0.001);
  clock.currentTime = 0.15;
  assert.equal(player.level, 1);
  clock.currentTime = 0.23;
  assert.equal(player.level, 0);
  player.interrupt();
  player.beginResponse();
  assert.equal(player.rmsAt(0.08), 0);
  assert.equal(player.level, 0);
  const input = new CaptureHealth();
  input.record(pcm(48000, () => 0.05));
  assert.ok(Math.abs(input.level - 0.3) < 0.001);
  input.record(pcm(48000, () => 0.9));
  assert.equal(input.level, 1);
  input.record(pcm(48000, () => 0));
  assert.equal(input.level, 0);
});

for (const rate of [16000, 24000, 44100, 48000]) {
  const dt = 2048 / rate;
  const nonzero = (data: ArrayBuffer) => new Int16Array(data).some(Boolean);
  test(
    "SNOOP rejects intermittent impacts, door vibration and fading glass rings at " + rate,
    () => {
      const signals = [
        (t: number) => (t % 0.105 < 0.005 ? 0.83 * sine(t, 600) : 0),
        (t: number) => Math.exp(-1.6 * t) * 0.8 * sine(t, 1840),
        (t: number) => 0.65 * sine(t, 52) * (0.6 + 0.35 * sine(t, 3)),
        (t: number) => 0.04 * sine(t, 380) * (0.8 + 0.17 * sine(t, 2)),
      ];
      for (const signal of signals) {
        const guard = new ReplyGuard(rate, true);
        for (let n = 0; n < Math.ceil(1 / dt); n++) {
          guard.capture(
            pcm(rate, (t) => signal(t + n * dt)),
            (n + 1) * dt,
            10,
            (data) => assert(!nonzero(data)),
          );
          assert.equal(guard.canInterrupt((n + 1) * dt, 10), false);
        }
      }
    },
  );

  test(
    "SNOOP rejects delayed attenuated playback, preserves distinct speech including onset at " +
      rate,
    () => {
      const { player } = createPlayer();
      const ref = (t: number) =>
        (0.35 + 0.18 * sine(t, 6) + 0.12 * sine(t, 9)) * (sine(t, 267) + 0.4 * sine(t, 568));
      player.push(pcm(24000, ref, 48000));
      for (const delay of [0.0182, 0.0945, 0.1576, 0.2018]) {
        const guard = new ReplyGuard(rate, true, player);
        const t0 = 0.015 + delay;
        for (let n = 0; n < Math.ceil(1 / dt); n++) {
          const input = pcm(rate, (t) => ref(t + n * dt) * 0.63);
          const now = t0 + (n + 1) * dt;
          guard.capture(input, now, player.playUntil, (data) => assert(!nonzero(data)));
          assert.equal(guard.canInterrupt(now, player.playUntil), false);
        }
      }
      const guard = new ReplyGuard(rate, true, player);
      const sent: ArrayBuffer[] = [];
      const onset = pcm(rate, (t) => 0.04 * sine(t, 3900) + 0.025 * sine(t, 4200));
      const send = (frame: ArrayBuffer) => {
        if (nonzero(frame)) sent.push(frame);
      };
      guard.capture(onset, 0.15, player.playUntil, send);
      assert.deepEqual(sent, []);
      const syllable = [onset];
      for (let i = 0; i < Math.ceil(0.36 / dt); i++) {
        const level = i % 2 ? 0.14 : 0.24;
        const frame = pcm(rate, (t) => level * sine(t, i % 2 ? 460 : 270));
        syllable.push(frame);
        guard.capture(frame, 0.15 + (i + 1) * dt, player.playUntil, send);
      }
      assert.ok(guard.canInterrupt(0.55, player.playUntil));
      assert.deepEqual(sent, syllable);
      assert.equal(guard.canInterrupt(1.3, player.playUntil), false);
    },
  );

  test("SNOOP learns a sustained background and keeps the capture clock at " + rate, () => {
    const guard = new ReplyGuard(rate, true);
    const noise = pcm(rate, (t) => 0.05 * sine(t, 198));
    let now = 0;
    for (; now < 3; now += dt) guard.capture(noise, now, 0, () => {});
    for (let i = 0; i < 10; i++) {
      guard.capture(
        pcm(rate, (t) => (i % 2 ? 0.07 : 0.105) * sine(t, 210)),
        now,
        10,
        (frame) => {
          assert.equal(frame.byteLength, 4096);
          assert.equal(nonzero(frame), false);
        },
      );
      now += dt;
    }
    const guard2 = new ReplyGuard(rate, true);
    const bass = pcm(rate, (t) => 0.5 * sine(t, 42));
    guard2.capture(bass, 0.02, 0, (frame) => {
      assert.equal(frame.byteLength, bass.byteLength);
      assert(Math.max(...new Int16Array(frame)) < Math.max(...new Int16Array(bass)) * 0.25);
    });
  });
}

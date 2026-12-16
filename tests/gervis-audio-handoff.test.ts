import { test } from "node:test";
import assert from "node:assert/strict";
import { TranslatorHandoff } from "../src/lib/translator/handoff.ts";
import { BargeIn } from "../src/lib/voice/audio-health.ts";
import { VoiceTransport } from "../src/lib/voice/transport.ts";

const pair = { source: "it", target: "es" } as const;
const render = (show: () => void) => show();

test("handoff requires a mounted, matching club and rejects duplicate or stale requests", () => {
  const coordinator = new TranslatorHandoff();
  assert.equal(coordinator.open("owner", pair, render), false);
  let mounted = false;
  const detach = coordinator.attach("owner", () => mounted);
  assert.equal(coordinator.open("owner", pair, render), false);
  assert.equal(coordinator.snapshot(), null);
  mounted = true;
  assert.equal(coordinator.open("different", pair, render), false);
  assert.equal(coordinator.open("owner", { source: "es", target: "es" }, render), false);
  assert.equal(coordinator.open("owner", pair, render), true);
  const first = coordinator.snapshot()!;
  assert.deepEqual(first, { owner: "owner", pair });
  assert.equal(coordinator.open("owner", undefined, render), false);
  detach();
  assert.equal(coordinator.snapshot(), null);
  coordinator.attach("other", () => true);
  assert.equal(coordinator.open("other", undefined, render), true);
  coordinator.close(first);
  assert.equal(coordinator.snapshot()?.owner, "other");
  coordinator.close(coordinator.snapshot()!);
  assert.equal(coordinator.snapshot(), null);
});

test("a mount that loses its scope during commit cannot acknowledge the handoff", () => {
  const coordinator = new TranslatorHandoff();
  const detach = coordinator.attach("owner", () => true);
  const accepted = coordinator.open("owner", pair, (show) => {
    show();
    detach();
  });
  assert.equal(accepted, false);
  assert.equal(coordinator.snapshot(), null);
});

test("local barge-in needs sustained signal, and unknown echo cancellation blocks speaker feedback", () => {
  const voice = new Int16Array(2048).fill(3200).buffer;
  const quiet = new Int16Array(2048).fill(400).buffer;
  const aec = new BargeIn(true);
  assert.equal(aec.inspect(voice, 0, 1), "forward");
  assert.equal(aec.inspect(quiet, 0.05, 1), "forward");
  assert.equal(aec.inspect(voice, 0.1, 1), "forward");
  assert.equal(aec.inspect(voice, 0.15, 1), "interrupt");
  assert.equal(aec.inspect(voice, 1.15, 1), "forward");
  for (const rate of [16000, 24000, 44100, 48000]) assert.ok((2 * 2048) / rate < 0.3);
  const fallback = new BargeIn(false);
  assert.equal(fallback.inspect(voice, 0, 0), "forward");
  assert.equal(fallback.inspect(voice, 0.5, 1), "echo");
  assert.equal(fallback.inspect(voice, 1.1, 1), "echo");
  assert.equal(fallback.inspect(voice, 1.13, 1), "forward");
});

function fixture() {
  let foreground = true;
  const sent: (string | ArrayBuffer)[] = [],
    errors: string[] = [],
    received: unknown[] = [];
  const socket = {
    readyState: 1,
    bufferedAmount: 0,
    send(data: string | ArrayBuffer) {
      sent.push(data);
    },
    close() {
      this.readyState = 3;
    },
    onopen() {},
    onmessage(_event: { data: unknown }) {},
  };
  const transport = new VoiceTransport({
    url: "wss://synthetic.invalid",
    sampleRate: 48000,
    payload: async () => ({ type: "AppStart", engine: "gervis" }),
    message: (message) => received.push(message),
    binary: (pcm) => received.push(pcm),
    phase: () => {},
    foreground: () => foreground,
    fatal: (error) => errors.push(error),
    socketFactory: () => socket as unknown as WebSocket,
  });
  return {
    sent,
    received,
    errors,
    transport,
    socket,
    message(value: unknown) {
      socket.onmessage({ data: JSON.stringify(value) });
    },
    hide() {
      foreground = false;
    },
  };
}

test("wrong engine cannot receive buffered audio even when a socket reports AppReady", async () => {
  const rig = fixture();
  await rig.transport.start();
  rig.socket.onopen();
  rig.transport.capture(new ArrayBuffer(4096));
  rig.message({ type: "AppReady", gervis: false });
  assert.deepEqual(rig.errors, ["GERVIS_UNAVAILABLE"]);
  assert.equal(rig.sent.filter((x) => x instanceof ArrayBuffer).length, 0);
  assert.equal(rig.socket.readyState, 3);
});

test("handoff acknowledgement precedes one stop, no late audio or administrative request survives", async () => {
  const rig = fixture();
  await rig.transport.start();
  rig.socket.onopen();
  rig.message({ type: "AppReady", gervis: true });
  const receipt = { type: "AppTranslatorResult", id: crypto.randomUUID(), opened: true };
  rig.transport.send(receipt);
  rig.transport.stop();
  rig.transport.stop();
  rig.message({ type: "AppProposal", id: "late" });
  rig.socket.onmessage({ data: new ArrayBuffer(4) });
  rig.transport.capture(new ArrayBuffer(4096));
  assert.deepEqual(rig.sent.slice(1), [JSON.stringify(receipt), "STOP"]);
  assert.equal(rig.received.length, 1);
  assert.equal(rig.transport.diagnostics().queuedInputBytes, 0);
});

test("hidden before socket opens prevents credentials, queued microphone and playback from crossing", async () => {
  const rig = fixture();
  await rig.transport.start();
  rig.transport.capture(new ArrayBuffer(4096));
  rig.hide();
  rig.socket.onopen();
  rig.message({ type: "AppReady", gervis: true });
  rig.socket.onmessage({ data: new ArrayBuffer(4) });
  assert.deepEqual(rig.sent, []);
  assert.deepEqual(rig.received, []);
  rig.transport.stop();
});

import { AudioGate } from "./audio";
import type { VoiceLanguage } from "../gervis-snoop/voice-copy";

type CaptureEvents = {
  error: (key: "micUnavailable" | "micEnded" | "processor") => void;
  ready: () => void;
  interrupt: () => void;
  limit: () => void;
  clip: (samples: Float32Array) => void;
  meter: (level: number) => void;
};

// The controller owns exactly one live track and one gate. A new task, reply
// or owner invalidates queued inference frames before they can become a turn.
export class AdaptiveCapture {
  private id = 0;
  private gate = new AudioGate();
  private mode: "busy" | "listening" | "reply" = "busy";
  private track?: MediaStreamTrack;
  private stream?: MediaStream;
  private context?: AudioContext;
  private processor?: AudioWorkletNode;
  private detector?: Worker;
  private stopped = false;
  private events: CaptureEvents;
  private pending = 0;
  private tailUntil = 0;
  private idle?: ReturnType<typeof setTimeout>;
  private watchdog?: ReturnType<typeof setTimeout>;
  constructor(events: CaptureEvents) {
    this.events = events;
  }

  setMode(next: "busy" | "listening" | "reply", barge = false) {
    if (!barge) {
      this.gate.reset();
      this.id++;
      if (this.mode === "reply") this.tailUntil = performance.now() + 240;
    }
    this.mode = next;
    clearTimeout(this.idle);
    if (next === "listening" && !this.stopped)
      this.idle = setTimeout(() => this.fail("micEnded"), 90000);
  }
  private fail = (reason: Parameters<CaptureEvents["error"]>[0]) => {
    if (!this.stopped) {
      this.close();
      this.events.error(reason);
    }
  };
  private tick() {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.fail("processor"), 3000);
  }
  private watch = () => {
    if (this.context?.state !== "running" || this.track?.muted || this.track?.readyState !== "live")
      this.fail("micEnded");
  };
  async start() {
    try {
      const ctx = (this.context = new AudioContext({ latencyHint: "interactive" }));
      if (!ctx.audioWorklet || ctx.sampleRate < 16000) throw Error();
      const worker = (this.detector = new Worker("/adaptive-vad.worker.js", {
        type: "module",
        name: "snoop-speech",
      }));
      this.watchdog = setTimeout(() => this.fail("processor"), 30000);
      let ready = false;
      let prepared = false;
      const connect = () => {
        if (this.stopped || !ready || !prepared || !this.stream) return;
        try {
          this.watch();
          if (this.stopped) return;
          const source = ctx.createMediaStreamSource(this.stream);
          const filter = ctx.createBiquadFilter();
          filter.type = "highpass";
          filter.frequency.value = 85;
          const node = (this.processor = new AudioWorkletNode(ctx, "snoop-capture", {
            channelCount: 1,
            channelCountMode: "explicit",
          }));
          node.onprocessorerror = () => this.fail("processor");
          const aec = this.track?.getSettings().echoCancellation === true;
          worker.onmessage = ({ data }) => {
            if (this.stopped) return;
            if (data.error) {
              this.fail("processor");
              return;
            }
            this.pending--;
            if (data.id !== this.id || this.mode === "busy") return;
            const result = this.gate.push(data.frame, data.p, this.mode === "reply", aec);
            this.events.meter(result.level);
            if (result.interrupt) this.events.interrupt();
            if (result.start) {
              clearTimeout(this.idle);
              this.idle = setTimeout(() => this.fail("micEnded"), 90000);
            }
            if (result.limit) this.events.limit();
            if (result.audio) this.events.clip(result.audio);
          };
          let count = 0;
          node.port.onmessage = ({ data: frame }) => {
            if (this.stopped) return;
            if (++count % 30 === 0) this.tick();
            if (this.mode === "busy" || performance.now() < this.tailUntil || document.hidden)
              return;
            if (++this.pending > 12) {
              this.fail("processor");
              return;
            }
            worker.postMessage({ id: this.id, frame }, [frame.buffer]);
          };
          const sink = ctx.createGain();
          sink.gain.value = 0;
          source.connect(filter).connect(node).connect(sink).connect(ctx.destination);
          ctx.onstatechange = this.watch;
          this.setMode("listening");
          this.tick();
          this.events.ready();
        } catch {
          this.fail("processor");
        }
      };
      worker.onerror = () => this.fail("processor");
      worker.onmessageerror = () => this.fail("processor");
      worker.onmessage = ({ data }) => {
        if (data.ready) {
          ready = true;
          connect();
        } else this.fail("processor");
      };
      const getMic = async () => {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: false,
            channelCount: 1,
          },
        });
        if (this.stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        this.stream = stream;
        const track = (this.track = stream.getAudioTracks()[0]);
        track.onmute = track.onended = this.watch;
      };
      await Promise.all([
        ctx.resume(),
        getMic(),
        ctx.audioWorklet.addModule("/adaptive-capture.worklet.js"),
      ]);
      prepared = true;
      connect();
    } catch {
      this.fail("micUnavailable");
    }
  }
  close() {
    this.stopped = true;
    this.id++;
    clearTimeout(this.idle);
    clearTimeout(this.watchdog);
    this.gate.reset();
    if (this.processor) {
      this.processor.port.close();
      this.processor.disconnect();
    }
    this.detector?.terminate();
    if (this.track) this.track.onended = this.track.onmute = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.context) {
      this.context.onstatechange = null;
      void this.context.close().catch(() => {});
      this.context = undefined;
    }
  }
}

export async function cachedRecognition() {
  try {
    if (!("caches" in globalThis)) return false;
    const models = await caches.open("snoop-translator-public-models-v1");
    const keys = new Set((await models.keys()).map((r) => r.url));
    return [
      "config.json",
      "generation_config.json",
      "tokenizer.json",
      "tokenizer_config.json",
      "preprocessor_config.json",
      "onnx/encoder_model_quantized.onnx",
      "onnx/decoder_model_merged_quantized.onnx",
    ].every((key) => keys.has("https://huggingface.co/Xenova/whisper-base/resolve/main/" + key));
  } catch {
    return false;
  }
}

// No Web Speech recognition fallback: its network route is browser-dependent.
// Closing or changing the operator disposes the worker, including model state.
export class CachedRecognizer {
  private worker?: Worker;
  close() {
    this.worker?.terminate();
    this.worker = undefined;
  }
  transcribe(samples: Float32Array, language: VoiceLanguage, signal: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
      if (signal.aborted) {
        reject(Error("Stopped"));
        return;
      }
      const warm = !!this.worker;
      const worker = (this.worker ??= new Worker("/adaptive-asr.worker.js", {
        type: "module",
        name: "snoop-offline",
      }));
      const finish = (text?: string) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        worker.onerror = worker.onmessageerror = worker.onmessage = null;
        if (text?.trim()) {
          resolve(text.trim());
        } else {
          this.close();
          reject(Error("Local model unavailable"));
        }
      };
      const stop = () => finish();
      const timer = setTimeout(stop, 30000);
      signal.addEventListener("abort", stop, { once: true });
      const send = () => worker.postMessage({ samples, language }, [samples.buffer]);
      worker.onmessage = ({ data }) => (data.ready ? send() : finish(data.text));
      worker.onerror = stop;
      worker.onmessageerror = stop;
      if (warm) send();
    });
  }
}

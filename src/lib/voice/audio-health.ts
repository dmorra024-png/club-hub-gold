import { z } from "zod";
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** Authenticated socket counters only. Never samples, text, identities or credentials. */
export const ServerAudioHealth = z
  .object({
    type: z.literal("AppAudioHealth"),
    inputFrames: count,
    inputBytes: count,
    forwardedInputBytes: count,
    outputFrames: count,
    outputBytes: count,
    providerUserMessages: count,
    providerAssistantMessages: count,
  })
  .strict();
export type ServerAudioHealthValue = z.infer<typeof ServerAudioHealth>;

/** Only use local speech to silence playback when the microphone confirms
 * acoustic echo cancellation. Detection never submits a command or transcript. */
export class BargeIn {
  private loudSamples = 0;
  private ambient = 0.006;
  private aec: boolean;
  constructor(echoCancellation: boolean) {
    this.aec = echoCancellation;
  }
  inspect(data: ArrayBuffer, now: number, playUntil: number) {
    if (!this.aec) return playUntil > 0 && now < playUntil + 0.12 ? "echo" : "forward";
    const samples = new DataView(data);
    let energy = 0;
    for (let i = 0; i + 1 < samples.byteLength; i += 2) {
      const sample = samples.getInt16(i, true) / 32768;
      energy += sample * sample;
    }
    const rms = Math.sqrt(energy / Math.max(1, samples.byteLength / 2));
    if (now >= playUntil) {
      this.ambient = this.ambient * 0.96 + Math.min(rms, 0.045) * 0.04;
      this.loudSamples = 0;
      return "forward";
    }
    // At 16–48 kHz, two consecutive 2048-sample frames span 85–256 ms.
    // A single short click or quiet residual echo should not cut off a reply.
    this.loudSamples =
      rms > Math.max(0.035, this.ambient * 2.8) ? this.loudSamples + samples.byteLength / 2 : 0;
    if (this.loudSamples < 4096) return "forward";
    this.loudSamples = 0;
    return "interrupt";
  }
}

export class CaptureHealth {
  private amplitude = 0;
  // Read by the voice indicator. A stalled processor must not look live.
  get level() {
    return performance.now() - this.lastFrame > 200 ? 0 : this.amplitude;
  }
  private frames = 0;
  private bytes = 0;
  private nonzeroFrames = 0;
  private lastFrame: number;
  private started: number;
  private processorErrors = 0;
  private invalidFrames = 0;
  constructor(now = performance.now()) {
    this.started = now;
    this.lastFrame = now;
  }
  record(data: ArrayBuffer, now = performance.now()) {
    if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength % 2) {
      this.invalidFrames++;
      return false;
    }
    this.frames++;
    this.bytes += data.byteLength;
    this.lastFrame = now;
    const pcm = new DataView(data);
    let signal = false,
      energy = 0;
    for (let i = 0; i < pcm.byteLength; i += 2) {
      const sample = pcm.getInt16(i, true);
      if (Math.abs(sample) > 16) signal = true;
      energy += sample * sample;
    }
    this.amplitude = Math.min(1, (6 / 32768) * Math.sqrt(energy / (pcm.byteLength / 2)));
    if (signal) this.nonzeroFrames++;
    return true;
  }
  processorFailed() {
    this.processorErrors++;
  }
  fault(running: boolean, muted: boolean, now = performance.now()) {
    if (!running) return "AUDIO_CONTEXT_BLOCKED";
    if (this.processorErrors) return "AUDIO_PROCESSOR_ERROR";
    if (now - this.started < 5000) return null;
    if (muted) return "MICROPHONE_MUTED";
    return now - this.lastFrame > 5000 ? "CAPTURE_NO_FRAMES" : null;
  }
  snapshot() {
    return {
      frames: this.frames,
      bytes: this.bytes,
      nonzeroFrames: this.nonzeroFrames,
      processorErrors: this.processorErrors,
      invalidFrames: this.invalidFrames,
    };
  }
}

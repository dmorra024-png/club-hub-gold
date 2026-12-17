// One 32 ms inference frame. No output ever leaves the device for silence.
const BLOCK = 512;
const LIMIT = Math.floor((15 * 16000) / BLOCK);
type Frame = { samples: Float32Array; rms: number; voiced: boolean; confident: boolean };
export class AudioGate {
  private floor = 0.002;
  private history: Frame[] = [];
  private clip: Float32Array[] = [];
  private gap = 0;
  private speech = 0;
  private overflow = false;
  get active() {
    return this.clip.length > 0;
  }
  reset() {
    this.history = [];
    this.clip = [];
    this.gap = 0;
    this.speech = 0;
    this.overflow = false;
  }
  push(
    samples: Float32Array,
    p: number,
    reply: boolean,
    aec: boolean,
  ): {
    start?: boolean;
    interrupt?: boolean;
    audio?: Float32Array;
    limit?: boolean;
    level: number;
  } {
    if (samples.length !== BLOCK || !Number.isFinite(p)) throw Error("Invalid VAD frame");
    let sum = 0,
      peak = 0;
    for (const x of samples) {
      sum += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    const rms = Math.sqrt(sum / BLOCK),
      level = Math.min(1, rms * 8);
    if (!Number.isFinite(rms)) throw Error("Invalid audio");
    // TTS does not expose samples to Web Audio. With no verified device AEC
    // use half duplex and offer the manual interruption control.
    if (reply && !aec) {
      this.reset();
      return { level: 0 };
    }
    const impact = peak > rms * 9;
    if (!reply && !this.active && p < 0.12 && !impact)
      this.floor += (Math.min(rms, 0.035) - this.floor) * 0.045;
    const voiced =
      !impact &&
      p >= (this.active ? 0.38 : 0.66) &&
      rms > Math.max(0.003, this.floor * (this.active ? 1.18 : 1.55));
    const confident = voiced && p >= 0.91 && rms >= Math.max(0.024, this.floor * 2.7);
    if (this.overflow) {
      this.gap = voiced ? 0 : this.gap + 1;
      if (this.gap >= 22) this.reset();
      return { level };
    }
    if (!this.active) {
      this.history.push({ samples, rms, voiced, confident });
      if (this.history.length > 14) this.history.shift();
      const onset = this.history
        .slice(reply ? -10 : -7)
        .filter((f) => (reply ? f.confident : f.voiced));
      if (!voiced || onset.length < (reply ? 8 : 5)) return { level };
      if (reply) {
        const levels = onset.map((x) => x.rms);
        // Reject steady music and fading reverberation, even for an occasional
        // high-confidence VAD false positive during local playback.
        if (
          !confident ||
          Math.max(...levels) < 1.32 * Math.min(...levels) ||
          !levels.some((x, i) => i > 0 && x > 1.15 * levels[i - 1])
        )
          return { level };
      }
      this.clip = this.history.map((f) => f.samples);
      this.history = [];
      this.speech = onset.length;
      return { level, start: true, interrupt: reply };
    }
    this.clip.push(samples);
    if (voiced) {
      this.gap = 0;
      this.speech++;
    } else this.gap++;
    if (this.gap >= (this.speech > 70 ? 26 : 19)) {
      // Preserve 192 ms of final consonants. No auto-splitting across the
      // provider limit: a command cut in half could change its meaning.
      const keep = this.clip.length - this.gap + 6;
      const audio = this.speech >= 6 ? new Float32Array(keep * BLOCK) : undefined;
      if (audio) for (let i = 0; i < keep; i++) audio.set(this.clip[i], i * BLOCK);
      this.reset();
      return { level, audio };
    }
    if (this.clip.length >= LIMIT) {
      this.reset();
      this.overflow = true;
      return { level, limit: true };
    }
    return { level };
  }
}
export function audioWav(samples: Float32Array) {
  if (samples.length < 3200 || samples.length > 240000) throw Error("Invalid audio length");
  const data = new Uint8Array(44 + 2 * samples.length),
    view = new DataView(data.buffer);
  const put = (offset: number, s: string) => data.set(new TextEncoder().encode(s), offset);
  put(0, "RIFF");
  view.setUint32(4, data.length - 8, true);
  put(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  put(36, "data");
  view.setUint32(40, data.length - 44, true);
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) throw Error("Invalid audio sample");
    view.setInt16(
      44 + 2 * i,
      Math.round(Math.max(-32768, Math.min(32767, samples[i] * 32768))),
      true,
    );
  }
  let binary = "";
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}

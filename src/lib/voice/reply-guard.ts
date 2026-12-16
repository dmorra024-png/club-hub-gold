// Only gate overlapping audio. A provider VAD event alone is not evidence
// that the operator wants to interrupt. No microphone data leaves this buffer
// during playback until a sustained, modulated signal is detected.
export class ReplyGuard {
  private floor = 0.006;
  private pending: Array<{ data: ArrayBuffer; rms: number; voiced: boolean }> = [];
  private confirmed = false;
  private last = -Infinity;
  private rate: number;
  private aec: boolean;

  constructor(rate: number, aec: boolean) {
    this.rate = rate;
    this.aec = aec;
  }

  reset() {
    this.pending = [];
    this.confirmed = false;
    this.last = -Infinity;
  }

  canInterrupt(now: number, until: number) {
    return now >= until || (this.confirmed && now - this.last < 0.5);
  }

  capture(data: ArrayBuffer, now: number, until: number, send: (frame: ArrayBuffer) => void) {
    const pcm = new DataView(data);
    const duration = data.byteLength / (2 * this.rate);
    if (now - this.last > duration + 0.18) this.reset();
    this.last = now;
    let energy = 0;
    let crossings = 0;
    let previous = 0;
    for (let i = 0; i + 1 < data.byteLength; i += 2) {
      const sample = pcm.getInt16(i, true) / 32768;
      if ((sample > 0) !== (previous > 0)) crossings++;
      previous = sample;
      energy += sample * sample;
    }
    const rms = Math.sqrt(energy / Math.max(1, data.byteLength / 2));
    if (!this.aec && until > 0 && now < until + 0.12) {
      send(new ArrayBuffer(data.byteLength));
      return;
    }
    if (now >= until) {
      // Preserve the onset of a command that straddles the end of a reply.
      if (this.aec && rms > 0.025 && this.pending.length && this.pending.filter(f => f.voiced).length * duration >= 0.12)
        for (const frame of this.pending) send(frame.data);
      this.reset();
      this.floor += (Math.min(rms, 0.035) - this.floor) * (1 - Math.exp(-duration / 1.8));
      send(data);
      return;
    }
    if (this.confirmed) {
      send(data);
      return;
    }

    // Reject low rumble and broadband hiss. Compare duration in seconds
    // because a 2048-sample frame spans 43–128 ms on supported devices.
    const hz = crossings / (2 * duration);
    const candidate = rms >= Math.max(0.044, this.floor * 2.4) && hz >= 80 && hz < 3400;
    // A word often has quiet consonants or a short break between syllables.
    // Keep at most 600 ms, never concatenate speech across separate noises.
    this.pending.push({ data, rms, voiced: candidate });
    while (this.pending.length * duration > 0.6) this.pending.shift();
    const voiced = this.pending.filter(f => f.voiced);
    if (!candidate) {
      const lastVoiced = voiced.at(-1);
      if (!lastVoiced || (this.pending.length - 1 - this.pending.indexOf(lastVoiced)) * duration > 0.13)
        this.pending = [];
      send(new ArrayBuffer(data.byteLength));
      return;
    }
    const levels = voiced.map(f => f.rms);
    if (voiced.length * duration >= 0.30 && this.pending.length * duration >= 0.32 &&
        Math.max(...levels) >= 1.28 * Math.min(...levels)) {
      this.confirmed = true;
      for (const frame of this.pending) send(frame.data);
      this.pending = [];
    } else {
      send(new ArrayBuffer(data.byteLength));
    }
  }
}

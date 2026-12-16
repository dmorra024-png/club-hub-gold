type PlaybackReference = { rmsAt: (seconds: number) => number };
type Frame = {
  data: ArrayBuffer;
  rms: number;
  hz: number;
  duration: number;
  voiced: boolean;
  complex: boolean;
};

// Compare the microphone and speaker energy contours using the shared
// AudioContext clock. A short correlation window rejects delayed copies
// of the reply without matching two people simply saying the same word.
const WINDOW_MS = 100;
const MAX_DELAY_MS = 230;
class EchoDetector {
  private bins = new Float32Array(WINDOW_MS).fill(-1);
  private previous = -Infinity;
  // Half-millisecond lag resolution. Reuse the reference for every shift.
  private reference = new Float32Array((WINDOW_MS + MAX_DELAY_MS) * 2);

  reset() {
    this.bins.fill(-1);
    this.previous = -Infinity;
  }

  matches(data: DataView, now: number, rate: number, speaker: PlaybackReference) {
    const start = now - data.byteLength / (2 * rate);
    const end = Math.floor(now * 1000);
    const origin = end - WINDOW_MS;
    const shift = end - this.previous;
    if (shift >= WINDOW_MS || shift < 0) this.bins.fill(-1);
    else {
      this.bins.copyWithin(0, shift);
      this.bins.fill(-1, WINDOW_MS - shift);
    }
    this.previous = end;
    for (let b = Math.max(origin, Math.ceil(start * 1000)); b < end; b++) {
      const first = Math.round((b / 1000 - start) * rate);
      const last = Math.round(((b + 1) / 1000 - start) * rate);
      let sum = 0;
      for (let j = first; j < last; j++) {
        const sample = data.getInt16(j * 2, true) / 32768;
        sum += sample * sample;
      }
      this.bins[b - origin] = Math.sqrt(sum / (last - first));
    }
    let count = 0,
      x = 0,
      xx = 0;
    for (const level of this.bins) {
      if (level < 0) continue;
      count++;
      x += level;
      xx += level * level;
    }
    const dx = count * xx - x * x;
    if (count < 39 || dx <= 0.01 * x * x) return false;

    // Normalized correlation tolerates mic gain changes. Ignore quiet and
    // steady output, and require a close match before suppressing speech.
    for (let i = 0; i < this.reference.length; i++) {
      this.reference[i] = speaker.rmsAt((origin + 0.5 - MAX_DELAY_MS + i / 2) / 1000);
    }
    for (let delay = 0; delay <= MAX_DELAY_MS * 2; delay++) {
      let y = 0,
        yy = 0,
        xy = 0;
      for (let i = 0; i < WINDOW_MS; i++) {
        const level = this.bins[i];
        if (level < 0) continue;
        const ref = this.reference[i * 2 + delay];
        y += ref;
        yy += ref * ref;
        xy += level * ref;
      }
      const dy = count * yy - y * y;
      const cov = count * xy - x * y;
      if (dy > 0.01 * y * y && cov > 0 && cov * cov >= 0.86 * dx * dy) return true;
    }
    return false;
  }
}

// A provider VAD event alone cannot interrupt playback. Captured frames
// stay in a bounded local pre-roll until we have sustained, modulated speech.
// The device AEC and noise suppression remain enabled independently.
export class ReplyGuard {
  private floor = 0.006;
  private pending: Frame[] = [];
  private confirmed = false;
  private last = -Infinity;
  private lastVoice = -Infinity;
  private echo = new EchoDetector();
  private rate: number;
  private aec: boolean;
  private speaker?: PlaybackReference;

  constructor(rate: number, aec: boolean, speaker?: PlaybackReference) {
    this.rate = rate;
    this.aec = aec;
    this.speaker = speaker;
  }

  reset() {
    this.pending = [];
    this.confirmed = false;
    this.last = this.lastVoice = -Infinity;
    this.echo.reset();
  }

  canInterrupt(now: number, until: number) {
    return now >= until || (this.confirmed && now - this.lastVoice < 0.5);
  }

  capture(data: ArrayBuffer, now: number, until: number, send: (frame: ArrayBuffer) => void) {
    if (!data.byteLength || data.byteLength % 2 !== 0) return;
    const pcm = new DataView(data);
    const duration = data.byteLength / (2 * this.rate);
    if (now - this.last > duration + 0.18 || now < this.last) this.reset();
    this.last = now;
    const silence = () => send(new ArrayBuffer(data.byteLength));
    if (!this.aec && until > 0 && now < until + 0.12) return silence();

    let energy = 0,
      crossings = 0,
      previous = 0,
      peak = 0;
    const blocks = new Float64Array(8);
    for (let i = 0; i < data.byteLength; i += 2) {
      const sample = pcm.getInt16(i, true) / 32768;
      if (sample > 0 !== previous > 0) crossings++;
      previous = sample;
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
      blocks[Math.floor((i * 8) / data.byteLength)] += sample * sample;
    }
    const rms = Math.sqrt((2 * energy) / data.byteLength);
    const hz = crossings / (2 * duration);
    // A clink or table impact can dominate the RMS of a whole frame.
    // Reject highly concentrated peaks and distinguish ringing from speech.
    const impact = peak > 10 * rms || Math.max(...blocks) > 0.64 * energy;
    const inBand = hz >= 80 && hz < 2400 && !impact;
    const complex = !impact && peak > 2.2 * rms;
    const overlapping = until > 0 && now < until;
    const tail = until > 0 && now < until + MAX_DELAY_MS / 1000;
    if (this.speaker && tail && this.echo.matches(pcm, now, this.rate, this.speaker)) {
      // Two voices can share an initial /s/ (including the wake word).
      // Keep that consonant locally but never count it as evidence of
      // interruption. A matching vowel clears the entire candidate.
      if (overlapping && complex && hz > 2400 && rms > 0.01) {
        this.pending.push({ data, rms, hz, duration, voiced: false, complex });
        this.pending = this.pending
          .slice(-Math.max(1, Math.floor(0.13 / duration)))
          .filter((f) => !f.voiced && f.hz > 2400);
      } else this.pending = [];
      this.confirmed = false;
      this.lastVoice = -Infinity;
      return silence();
    }

    // Adapt slowly on potential speech, faster on stationary room noise.
    // Don't learn the assistant's voice or short impacts as the room floor.
    const quietLimit = Math.max(0.044, this.floor * 2.4);
    if (!overlapping && !impact) {
      const seconds = inBand && rms > quietLimit ? 3.5 : 0.7;
      this.floor += (Math.min(rms, 0.045) - this.floor) * (1 - Math.exp(-duration / seconds));
    }
    // A pitched vowel can be quieter than a table impact. Leave a margin
    // above the floor even on AGC-equipped phones.
    const candidate = inBand && rms >= (complex ? Math.max(0.027, this.floor * 2.05) : quietLimit);
    if (!overlapping) {
      // Preserve the onset of a command that straddles the end of a reply.
      if (this.aec && rms > 0.025 && this.voiceTime() >= 0.12)
        for (const frame of this.pending) send(frame.data);
      this.pending = [];
      this.confirmed = false;
      if (!tail) this.echo.reset();
      if (inBand && rms > Math.max(0.01, this.floor * 1.5)) this.lastVoice = now;
      // Softly attenuate isolated out-of-band noise between words. Do not
      // gate quiet syllables, or change the microphone clock/frame size.
      // Preserve high-frequency sibilants at the onset of a word.
      if (
        now - this.lastVoice > 0.23 &&
        rms > 0.018 &&
        (impact || hz < 68 || (!complex && hz > 4400))
      ) {
        const filtered = new DataView(new ArrayBuffer(data.byteLength));
        const gain = Math.min(0.2, Math.max(0.003, this.floor) / rms);
        for (let i = 0; i < data.byteLength; i += 2)
          filtered.setInt16(i, pcm.getInt16(i, true) * gain, true);
        send(filtered.buffer);
      } else send(data);
      return;
    }

    if (candidate) this.lastVoice = now;
    if (this.confirmed && now - this.lastVoice < 0.5) return send(data);
    this.confirmed = false;

    // A word often has quiet consonants or a short break between syllables.
    // A 2048-sample frame spans 43-128 ms on supported devices.
    this.pending.push({ data, rms, hz, duration, voiced: candidate, complex });
    while (this.pending.length * duration > 0.6) this.pending.shift();
    if (!candidate) {
      if (now - this.lastVoice > 0.13) {
        // Keep up to 130 ms of initial consonants, e.g. /s/ before a vowel.
        // Never splice two unrelated impacts or retain previous voiced frames.
        this.pending =
          !impact && hz > 68 && rms > 0.006
            ? this.pending.slice(-Math.max(1, Math.floor(0.13 / duration))).filter((f) => !f.voiced)
            : [];
      }
      return silence();
    }
    const voiced = this.pending.filter((frame) => frame.voiced);
    const levels = voiced.map((f) => f.rms);
    const frequencies = voiced.map((f) => f.hz);
    const speech = this.voiceTime();
    const modulated = Math.max(...levels) >= 1.28 * Math.min(...levels);
    const rise = levels.some((level, i) => i > 0 && level > levels[i - 1] * 1.1);
    // A changing speech contour can be passed sooner. The conservative
    // window still applies to narrow sustained sounds; a decaying tone
    // alone (glass or a door) must never be treated as an interruption.
    const distinct =
      Math.max(...frequencies) >= 1.25 * Math.min(...frequencies) &&
      frequencies.filter((hz) => hz < 1400).length >= Math.ceil(voiced.length * 0.6);
    const first = this.pending[0];
    const vowel = voiced.filter((f) => f.complex && f.hz < 1500).length * duration;
    const syllable =
      first?.complex &&
      first.hz > 1500 &&
      first.rms > 0.01 &&
      rms > first.rms * 1.6 &&
      vowel >= 0.12 &&
      this.pending.length * duration >= 0.21;
    const contour = modulated && distinct && rise && speech >= 0.2;
    const sustained =
      modulated && (rise || distinct) && speech >= 0.3 && this.pending.length * duration >= 0.32;
    if (syllable || contour || sustained) {
      this.confirmed = true;
      for (const frame of this.pending) send(frame.data);
      this.pending = [];
    } else silence();
  }

  private voiceTime() {
    let duration = 0;
    for (const frame of this.pending) if (frame.voiced) duration += frame.duration;
    return duration;
  }
}

// Fixed 32 ms blocks at 16 kHz even when the OS runs the audio graph at
// 44.1 or 48 kHz. Keep the fractional box filter across worklet boundaries.
class SnoopCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = sampleRate / 16000;
    this.sum = 0;
    this.frame = new Float32Array(512);
    this.i = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const stride = sampleRate / 16000;
    for (let i = 0; i < channel.length; i++) {
      const n = Math.min(this.left, 1);
      this.sum += n * channel[i];
      this.left -= n;
      if (this.left <= 1e-10) {
        this.frame[this.i++] = this.sum / stride;
        if (this.i === 512) {
          this.port.postMessage(this.frame, [this.frame.buffer]);
          this.frame = new Float32Array(512);
          this.i = 0;
        }
        this.left = stride - (1 - n);
        this.sum = (1 - n) * channel[i];
      }
    }
    return true;
  }
}
registerProcessor("snoop-capture", SnoopCapture);

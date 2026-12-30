class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    // Keep voice activity timing independent of the microphone sample rate.
    this.frame = Math.round(sampleRate / 50);
    this.buf = new Float32Array(this.frame);
    this.count = 0;
  }
  process(inputs, outputs) {
    const channel = inputs[0]?.[0];
    // Firefox can provide no input channels during silence. Preserve the
    // duration of that render block so the end of an utterance is detectable.
    // Never echo microphone data to the output.
    const length = channel?.length || outputs[0]?.[0]?.length || 0;
    for (let i = 0; i < length; i++) {
      this.buf[this.count++] = channel?.[i] ?? 0;
      if (this.count === this.buf.length) {
        this.port.postMessage(this.buf, [this.buf.buffer]);
        this.buf = new Float32Array(this.frame);
        this.count = 0;
      }
    }
    return true;
  }
}
registerProcessor("chatbob-capture", Capture);

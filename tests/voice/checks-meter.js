// Test-only, silent worklet. Timestamp virtual input onset and the last
// nonzero output sample. No samples are returned to the page or persisted.
class LatencyProbe extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.input = !!options.processorOptions.input;
    this.last = -1;
    this.stop = -1;
    this.port.onmessage = () => {
      this.stop = currentFrame;
    };
  }
  process(inputs) {
    if (this.done) return false;
    const samples = inputs[0]?.[0];
    if (samples)
      for (let i = 0; i < samples.length; i++) {
        if (this.input) {
          if (Math.abs(samples[i]) >= 0.001) {
            this.done = true;
            this.port.postMessage({ at: (currentFrame + i) / sampleRate });
            return false;
          }
        } else if (samples[i] !== 0) this.last = currentFrame + i;
      }
    // Require at least 100 ms of observation after the pause. The output
    // must have stayed exactly zero for the final 50 ms.
    if (
      !this.input &&
      this.stop >= 0 &&
      currentFrame - this.stop >= 0.1 * sampleRate &&
      this.last >= 0 &&
      currentFrame - this.last >= 0.05 * sampleRate
    ) {
      this.done = true;
      this.port.postMessage({ at: (this.last + 1) / sampleRate });
      return false;
    }
    return true;
  }
}
registerProcessor("voice-latency-probe", LatencyProbe);

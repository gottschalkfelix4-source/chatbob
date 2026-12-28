/** A capture frame spans 20 ms. Average while downsampling and interpolate
 * when upsampling, keeping each packet exactly 480 mono samples at 24 kHz. */
export function pcm24(samples: Float32Array) {
  const data = new ArrayBuffer(960),
    view = new DataView(data);
  const stride = samples.length / 480;
  if (!stride) throw Error("Missing audio samples");
  for (let i = 0; i < 480; i++) {
    let x = 0;
    const start = i * stride,
      end = (i + 1) * stride;
    if (stride >= 1) {
      for (
        let j = Math.floor(start);
        j < Math.ceil(end) && j < samples.length;
        j++
      ) {
        x +=
          (samples[j] * (Math.min(end, j + 1) - Math.max(start, j))) / stride;
      }
    } else {
      const j = Math.floor(start);
      x =
        samples[j] +
        ((samples[j + 1] ?? samples[j]) - samples[j]) * (start - j);
    }
    view.setInt16(
      i * 2,
      Math.max(-32768, Math.min(32767, Math.round((x || 0) * 32768))),
      true,
    );
  }
  return data;
}

/** Pending input stays in memory only, even when the previous turn is being
 * cancelled. Never send a replay or a duplicate commit when ready arrives. */
export class Recording {
  private chunks: ArrayBuffer[] = [];
  private sent = false;
  frames = 0;
  complete = false;
  append(samples: Float32Array) {
    if (this.complete) return;
    this.frames++;
    this.chunks.push(pcm24(samples));
    if (this.frames >= 2500) this.complete = true;
  }
  flush(socket: Pick<WebSocket, "send">) {
    if (this.sent) return;
    for (const chunk of this.chunks) socket.send(chunk);
    this.chunks = [];
    if (this.complete) {
      this.sent = true;
      socket.send("commit");
    }
  }
}

/** Schedule PCM without waiting for the end of the provider response. The
 * browser clock accounts for gaps and excludes queued audio on interruption. */
export class RealtimeOutput {
  private queued = new Map<
    AudioBufferSourceNode,
    { start: number; length: number }
  >();
  private played = 0;
  private tail = 0;
  constructor(
    private context: AudioContext,
    private drained: () => void,
  ) {}
  get playing() {
    return this.queued.size > 0;
  }
  get elapsed() {
    let n = this.played;
    for (const { start, length } of this.queued.values()) {
      n += Math.max(0, Math.min(length, this.context.currentTime - start));
    }
    return Math.round(n * 1000);
  }
  append(pcm: ArrayBuffer) {
    if (!pcm.byteLength || pcm.byteLength % 2 || pcm.byteLength > 262144)
      throw Error("Invalid PCM");
    const ctx = this.context,
      block = ctx.createBuffer(1, pcm.byteLength / 2, 24000);
    const floats = block.getChannelData(0),
      view = new DataView(pcm);
    for (let i = 0; i < floats.length; i++)
      floats[i] = view.getInt16(2 * i, true) / 32768;
    const source = ctx.createBufferSource(),
      start = Math.max(this.tail, ctx.currentTime + 0.018);
    this.tail = start + block.duration;
    source.buffer = block;
    this.queued.set(source, { start, length: block.duration });
    source.onended = () => {
      if (!this.queued.delete(source)) return;
      this.played += block.duration;
      source.disconnect();
      if (!this.playing) this.drained();
    };
    source.connect(ctx.destination);
    source.start(start);
  }
  stop() {
    this.played = this.elapsed / 1000;
    for (const source of this.queued.keys()) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* A scheduled node may not have started yet. */
      }
      source.disconnect();
    }
    this.queued.clear();
    this.tail = 0;
  }
}

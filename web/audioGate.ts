// Each interruption invalidates pending synthesis, buffered output and late chunks.
export class AudioGate {
  private epoch = 0;
  private pending = new AbortController();
  private active?: () => void;
  private chain = Promise.resolve();
  current() {
    return this.epoch;
  }
  interrupt() {
    this.epoch++;
    this.pending.abort();
    this.pending = new AbortController();
    this.active?.();
    this.active = undefined;
    this.chain = Promise.resolve();
  }
  enqueue(
    make: (signal: AbortSignal) => Promise<Blob>,
    play: (blob: Blob, stop: (f: () => void) => void) => Promise<void>,
    onError: (e: unknown) => void,
  ) {
    const token = this.epoch,
      signal = this.pending.signal;
    this.chain = this.chain.then(async () => {
      if (token !== this.epoch) return;
      try {
        const data = await make(signal);
        if (token !== this.epoch) return;
        await play(data, (f) => {
          if (token === this.epoch) this.active = f;
          else f();
        });
      } catch (e) {
        if (token === this.epoch) onError(e);
      } finally {
        if (token === this.epoch) this.active = undefined;
      }
    });
    return this.chain;
  }
}

type Frame = Float32Array;
type Detection = {
  rms: number;
  onset?: boolean;
  started?: Frame[];
  preview?: Frame[];
  complete?: Frame[];
  tooLong?: boolean;
};

// 20 ms frames, a short preroll to keep initial consonants, and a higher
// threshold during playback. A press never includes audio from before it.
export class VoiceActivity {
  private frames: Frame[] = [];
  private active = false;
  private duration = 0;
  private loud = 0;
  private quiet = 0;
  private previewAt = 3400;
  private readonly maxDuration: number;
  constructor(
    private rate: number,
    private threshold: number,
    private silence: number,
  ) {
    this.maxDuration = Math.min(50000, (3000000 * 1000) / rate);
  }
  reset() {
    this.frames = [];
    this.active = false;
    this.duration = this.loud = this.quiet = 0;
    this.previewAt = 3400;
  }
  step(
    samples: Frame,
    manual: boolean,
    held: boolean,
    playing: boolean,
  ): Detection {
    const ms = (1000 * samples.length) / this.rate;
    let energy = 0;
    for (const n of samples) energy += n * n;
    const event: Detection = { rms: Math.sqrt(energy / samples.length) };
    if (manual && !held) {
      if (this.active && this.duration >= 160) event.complete = this.frames;
      this.reset();
      return event;
    }
    this.frames.push(samples);
    this.duration += ms;
    const loud = manual || event.rms > this.threshold * (playing ? 1.7 : 1);
    if (loud) {
      this.loud += ms;
      this.quiet = 0;
    } else {
      this.quiet += ms;
      this.loud = this.quiet > 40 ? 0 : Math.max(0, this.loud - ms);
    }
    if (!this.active) {
      while (this.duration > 260 && this.frames.length > 1) {
        this.duration -= (1000 * this.frames.shift()!.length) / this.rate;
      }
      if (!manual && this.loud < (playing ? 140 : 100)) return event;
      event.onset = this.active = true;
      event.started = this.frames.slice();
    }
    if (this.quiet >= this.silence || this.duration >= this.maxDuration) {
      event.complete = this.frames;
      event.tooLong = this.duration >= this.maxDuration;
      this.reset();
    } else if (this.duration >= this.previewAt) {
      event.preview = this.frames.slice();
      // Avoid repeatedly submitting an ever-growing recording on each frame.
      this.previewAt += Math.max(5000, this.previewAt * 0.8);
    }
    return event;
  }
}

// Filter the cumulative stream before extracting sentences. An unfinished
// Markdown fence stays silent, even when the closing fence has yet to arrive.
export function readableSpeech(markdown: string) {
  let fence = "";
  const lines: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const marker = line.match(/^\s*(\x60{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (/^(?: {4}|\t)|\|.*\||^(?:\s*[-*_]){3,}\s*$/.test(line)) continue;
    const text = line
      .replace(/\x60+.*?(?:\x60+|$)/g, " ")
      .replace(/!?\[([^\]]*)\]\([^)]*(?:\)|$)/g, "$1")
      .replace(/(?:https?:\/\/|www\.)\S+|<[^>]*(?:>|$)/gi, " ")
      .replace(/^\s*(?:[-+]\s+|>\s*|#+\s*)|[*_~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text) lines.push(text);
  }
  return lines.join("\n");
}

// Return the length of the stable prefix. Empty output means wait for more
// stream data. Prefer complete sentences over isolated punctuation or numbers.
export function speechBoundary(text: string, finished: boolean) {
  const limit = 440;
  const head = text.slice(0, limit);
  for (const match of head.matchAll(/[.?!…]["“”'’)]?(?=\s)|\n/g)) {
    const end = match.index! + match[0].length;
    if (end < 3) continue;
    if (
      /(?:\b(?:Dr|Prof|Nr|ca|z|B|bzw|d|h|Mr|Ms|St)|\b\d+)\.$/i.test(
        head.slice(0, end),
      )
    )
      continue;
    return end;
  }
  if (text.length > limit)
    return head.lastIndexOf(" ") > limit / 2 ? head.lastIndexOf(" ") : limit;
  return finished ? text.length : 0;
}

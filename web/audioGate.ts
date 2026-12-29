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
  hold?: boolean;
  sustained?: boolean;
  onset?: boolean;
  discarded?: boolean;
  started?: Frame[];
  preview?: Frame[];
  complete?: Frame[];
  tooLong?: boolean;
};

// Local playback hint only. Check the existing preroll for a growing voiced
// segment. After a quiet block, require a much stronger initial syllable.
function voicedRise(frames: Frame[], rate: number, threshold: number) {
  if (frames.length < 6) return false;
  const start = frames.length - 6;
  let quiet = false,
    early = 0,
    late = 0,
    peak = 0;
  for (let i = 0; i < 6; i++) {
    const block = frames[start + i];
    if (!block.length || block.length !== frames[start].length) return false;
    let sum = 0;
    for (const v of block) sum += v * v;
    const power = sum / block.length;
    if (power < Math.max(0.006, threshold * 0.4) ** 2) quiet = true;
    if (i < 2) early += power;
    if (i >= 3) late += power;
  }
  late /= 3;
  early /= 2;
  const minimum = quiet
    ? Math.max(0.125, threshold * 4.1)
    : Math.max(0.06, threshold * 2.35);
  if (late < minimum ** 2 || late < early * 3) return false;
  // Measure the RMS envelope over 60 ms at ~2 kHz. Pitch changes within
  // a syllable tolerate more variation here than in the raw samples.
  const stride = Math.max(1, Math.floor(rate / 2000)),
    reducedRate = rate / stride;
  const size = frames.at(-1)!.length;
  const xs = new Float32Array(Math.ceil((size * 3) / stride));
  for (let i = 0; i < xs.length; i++) {
    const n = i * stride;
    const stop = Math.min(size * 3, n + stride);
    let sum = 0;
    for (let j = n; j < stop; j++) {
      const x = frames[start + 3 + Math.floor(j / size)][j % size];
      sum += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    xs[i] = Math.sqrt(sum / (stop - n));
  }
  // Remove slow changes over ~12 ms, including the envelope of a rising
  // noise burst. Require substantial periodic modulation and reject clicks
  // or simple tones by their peak-to-RMS ratio.
  const radius = Math.round(reducedRate * 0.006);
  const cumulative = new Float32Array(xs.length + 1);
  for (let i = 0; i < xs.length; i++) cumulative[i + 1] = cumulative[i] + xs[i];
  let variation = 0;
  for (let i = 0; i < xs.length; i++) {
    const from = Math.max(0, i - radius),
      to = Math.min(xs.length, i + radius + 1);
    xs[i] -= (cumulative[to] - cumulative[from]) / (to - from);
    variation += xs[i] * xs[i];
  }
  if (variation < xs.length * late * 0.3 ** 2) return false;
  const crest = peak / Math.sqrt(late);
  if (crest < 2.85 || crest > 5.6) return false;
  const maxLag = Math.floor(reducedRate / 75);
  let best = 0;
  for (let lag = Math.ceil(reducedRate / 360); lag <= maxLag; lag++) {
    let cross = 0,
      a = 0,
      b = 0;
    for (let i = maxLag; i < xs.length; i++) {
      const left = xs[i],
        right = xs[i - lag];
      cross += left * right;
      a += left * left;
      b += right * right;
    }
    if (a * b > 0) best = Math.max(best, cross / Math.sqrt(a * b));
  }
  return best > 0.67 && best < 0.99;
}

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
    private interim = true,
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
    localHold = false,
  ): Detection {
    const ms = (1000 * samples.length) / this.rate;
    let energy = 0;
    for (const n of samples) energy += n * n;
    const event: Detection = { rms: Math.sqrt(energy / samples.length) };
    if (manual && !held) {
      if (this.active && this.duration >= 160) event.complete = this.frames;
      else if (this.active) event.discarded = true;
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
      if (!manual && this.loud < (playing ? 140 : 100)) {
        if (playing && loud && this.loud >= 40) event.sustained = true;
        if (
          localHold &&
          playing &&
          loud &&
          this.loud >= 60 &&
          voicedRise(this.frames, this.rate, this.threshold)
        )
          event.hold = true;
        return event;
      }
      event.onset = this.active = true;
      event.started = this.frames.slice();
    }
    if (this.quiet >= this.silence || this.duration >= this.maxDuration) {
      event.complete = this.frames;
      event.tooLong = this.duration >= this.maxDuration;
      this.reset();
    } else if (this.interim && loud && this.duration >= this.previewAt) {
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

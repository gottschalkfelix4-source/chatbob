import { it, expect, vi } from "vitest";
import {
  AudioGate,
  VoiceActivity,
  readableSpeech,
  speechBoundary,
} from "./audioGate";
it("T15: aborts audio immediately and drops late and queued responses", async () => {
  const gate = new AudioGate(),
    play = vi.fn(async () => {}),
    err = vi.fn();
  let deliver!: (b: Blob) => void;
  const awaiting = new Promise<Blob>((resolve) => {
    deliver = resolve;
  });
  const old = gate.enqueue(() => awaiting, play, err);
  const queued = gate.enqueue(async () => new Blob(), play, err);
  await Promise.resolve();
  gate.interrupt();
  deliver(new Blob());
  await Promise.all([old, queued]);
  expect(play).not.toHaveBeenCalled();
  const stop = vi.fn();
  await new Promise<void>((resolve) => {
    gate.enqueue(
      async () => new Blob(),
      async (_, onStop) =>
        new Promise<void>((done) => {
          onStop(() => {
            stop();
            done();
          });
          resolve();
        }),
      err,
    );
  });
  gate.interrupt();
  expect(stop).toHaveBeenCalledOnce();
  await gate.enqueue(async () => new Blob(), play, err);
  expect(play).toHaveBeenCalledOnce();
  expect(err).not.toHaveBeenCalled();
});

it("drops queued speech when a new turn starts, even if an old player fails late", async () => {
  const gate = new AudioGate(),
    played = vi.fn(),
    err = vi.fn();
  let fail!: (e: Error) => void;
  const old = gate.enqueue(
    async () => new Blob(),
    async () =>
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
    err,
  );
  await Promise.resolve();
  await Promise.resolve();
  gate.interrupt();
  await gate.enqueue(
    async () => new Blob(),
    async () => played(),
    err,
  );
  fail(Error("previous turn"));
  await old;
  expect(err).not.toHaveBeenCalled();
  expect(played).toHaveBeenCalledOnce();
});

const block = (amplitude: number, rate = 48000) =>
  new Float32Array(rate / 50).fill(amplitude);
it.each([16000, 44100, 48000, 96000])(
  "keeps consonants and submits one final contiguous utterance at %i Hz",
  (rate) => {
    const vad = new VoiceActivity(rate, 0.03, 300);
    const step = (v: number) => vad.step(block(v, rate), false, false, false);
    for (let i = 0; i < 80; i++) expect(step(0).onset).toBeUndefined();
    for (let i = 0; i < 4; i++) expect(step(0.08).onset).toBeUndefined();
    expect(step(0.08).onset).toBe(true);
    let previews = 0;
    for (let i = 0; i < 500; i++) {
      const event = step(0.08);
      expect(event.onset).toBeUndefined();
      if (event.preview) previews++;
    }
    expect(previews).toBe(2);
    for (let i = 0; i < 14; i++) expect(step(0).complete).toBeUndefined();
    const utterance = step(0).complete!;
    expect(utterance).toHaveLength(13 + 500 + 15);
    expect(utterance[0][0]).toBe(0);
    for (let i = 0; i < 100; i++) expect(step(0).complete).toBeUndefined();
  },
);

it("rejects short spikes, raises the threshold during playback, and discards buffered data on mute", () => {
  const vad = new VoiceActivity(48000, 0.03, 300);
  const step = (v: number) => vad.step(block(v), false, false, true);
  for (let i = 0; i < 80; i++) expect(step(0.04).onset).toBeUndefined();
  for (let i = 0; i < 5; i++) step(0.12);
  for (let i = 0; i < 15; i++) expect(step(0).complete).toBeUndefined();
  for (let i = 0; i < 6; i++) expect(step(0.12).onset).toBeUndefined();
  expect(step(0.12).onset).toBe(true);
  vad.reset();
  for (let i = 0; i < 100; i++) expect(step(0).complete).toBeUndefined();
});

it("does not send audio before a press or after the release", () => {
  const vad = new VoiceActivity(48000, 0.03, 300);
  const step = (held: boolean) =>
    vad.step(block(held ? 0.05 : 0.9), true, held, false);
  for (let i = 0; i < 80; i++) expect(step(false).onset).toBeUndefined();
  expect(step(true).onset).toBe(true);
  for (let i = 0; i < 19; i++) step(true);
  const final = step(false).complete!;
  expect(final).toHaveLength(20);
  expect(final.every((f) => f[0] < 0.1)).toBe(true);
  expect(step(false).complete).toBeUndefined();
});

it("prevents microphone clips over the upload limit at high input sample rates", () => {
  const vad = new VoiceActivity(96000, 0.03, 300);
  const frame = block(0.1, 96000);
  let event;
  for (let i = 0; i < 2500 && !event?.complete; i++)
    event = vad.step(frame, false, false, false);
  expect(event!.tooLong).toBe(true);
  expect(event!.complete!.length * frame.length * 2 + 44).toBeLessThan(
    6 * 1024 * 1024,
  );
});

it("skips even unfinished Markdown code, links and tables while reading a stream", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const src =
    "**Hinweis.**\n[Dokument](https://test.invalid/a)\n| Datum | Kosten |\n" +
    fence +
    'js\nalert("Code. Ende")';
  expect(readableSpeech(src)).toBe("Hinweis.\nDokument");
  expect(
    readableSpeech(
      src + "\n" + fence + "\nFinanzplan https://localhost/123?abc",
    ),
  ).toBe("Hinweis.\nDokument\nFinanzplan");
  expect(readableSpeech("~~~sh\nsilent.")).toBe("");
  const text = "Dr. Meyer zahlt 3.500 Euro. Weitere Angaben";
  expect(text.slice(0, speechBoundary(text, false))).toBe(
    "Dr. Meyer zahlt 3.500 Euro.",
  );
  expect(speechBoundary("Unvollständig", false)).toBe(0);
  expect(speechBoundary("Unvollständig", true)).toBe(13);
});

it.each([16000, 44100, 48000, 96000])(
  "T15: the local preview never changes acquisition or upload gates at %i Hz",
  (rate) => {
    const frames = (signal: (n: number, t: number) => number) =>
      Array.from({ length: 6 }, (_, n) =>
        Float32Array.from({ length: rate / 50 }, (_, i) =>
          signal(n, n * 0.02 + i / rate),
        ),
      );
    const level = [0.02, 0.024, 0.03, 0.072, 0.1, 0.118];
    const harmonic = (i: number, t: number) => {
      const phase = 2 * Math.PI * (120 * t + 15 * t * t);
      let sum = 0;
      for (let k = 1; k <= 6; k++) sum += Math.cos(k * phase);
      return (level[i] * sum) / Math.sqrt(3);
    };
    let seed = 127;
    const noise = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2147483648 - 1;
    };
    const clean = frames(harmonic);
    const disturbances = [
      frames((n, t) => (n === 2 && t < 0.041 ? 0.8 : 0)), // click
      frames((n, t) => level[n] * 1.41 * Math.sin(2 * Math.PI * 180 * t)), // tone
      frames((n, t) => 0.08 * harmonic(n, t)), // attenuated speech echo
      frames((n, t) => 0.03 * Math.sin(2 * Math.PI * 88 * t) + noise() * 0.004), // steady hum
      frames((n, t) =>
        t < 0.11 ? Math.min(0.6, 0.015 + level[n]) * noise() * 1.7 : 0,
      ), // broadband burst
    ];
    for (const threshold of [0.02, 0.028]) {
      const count = (input: Float32Array[], enabled: boolean) => {
        const detector = new VoiceActivity(rate, threshold, 300);
        const silence = Array(20).fill(block(0, rate));
        const events = [...silence, ...input, ...silence].map((samples) =>
          detector.step(samples, false, false, true, enabled),
        );
        return {
          hold: events.filter((e) => e.hold).length,
          onsets: events.filter((e) => e.onset).length,
          sent: events.filter((e) => e.complete || e.started || e.preview)
            .length,
        };
      };
      expect(count(clean, true)).toEqual({ hold: 1, onsets: 0, sent: 0 });
      expect(count(clean, false)).toEqual({ hold: 0, onsets: 0, sent: 0 });
      for (const noise of disturbances)
        expect(count(noise, true)).toEqual({ hold: 0, onsets: 0, sent: 0 });
      const speech = [
        ...clean,
        ...Array(4).fill(block(0, rate)),
        ...Array(9).fill(block(0.12, rate)),
      ];
      expect(count(speech, true)).toEqual({ hold: 1, onsets: 1, sent: 2 });
      expect(count(speech, false)).toEqual({ hold: 0, onsets: 1, sent: 2 });
    }
  },
);

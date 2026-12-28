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

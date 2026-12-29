import { expect, it, vi } from "vitest";
import { captureFrame, captureRate } from "./microphone";
import { VoiceActivity } from "./audioGate";
vi.mock("./api", () => ({ t: (de: string) => de }));

it.each([
  8000, 16000, 22050, 24000, 44100, 48000, 88200, 96000, 176400, 192000,
])("preserves duration and the speech band for a %i Hz input", (rate) => {
  const source = Float32Array.from({ length: rate / 50 }, (_, i) =>
    Math.sin((2 * Math.PI * 1000 * i) / rate),
  );
  const actual = captureFrame(source, rate);
  const target = captureRate(rate);
  expect(actual.length / target).toBeCloseTo(0.02, 6);
  expect(target).toBeLessThanOrEqual(48000);
  if (rate <= 48000) expect(actual).toBe(source);
  // Compare against a sine sampled at the middle of each averaging window.
  const delta = (rate / target - 1) / 2;
  const maxError = actual.reduce(
    (max, v, i) =>
      Math.max(
        max,
        Math.abs(
          v - Math.sin(2 * Math.PI * 1000 * (i / target + delta / rate)),
        ),
      ),
    0,
  );
  expect(maxError).toBeLessThan(0.008);
  const vad = new VoiceActivity(target, 0.02, 300);
  let elapsed = 0,
    done;
  while (!done && elapsed < 2600) {
    elapsed++;
    done = vad.step(actual, false, false, false).complete;
  }
  expect(done).toHaveLength(2500);
  expect(44 + done!.length * actual.length * 2).toBeLessThan(6 * 1024 * 1024);
});

it("averages adjacent high-rate samples without sending the first sample of every pair", () => {
  const noise = Float32Array.from({ length: 1920 }, (_, i) => (i % 2 ? -1 : 1));
  expect(captureFrame(noise, 96000)).toEqual(new Float32Array(960));
});

it("reports an abandoned short push once, discards it and keeps nothing in the next recording", () => {
  const vad = new VoiceActivity(48000, 0.02, 300);
  const step = (v: number, held: boolean) =>
    vad.step(new Float32Array(960).fill(v), true, held, false);
  for (let i = 0; i < 7; i++) step(0.8, true);
  expect(step(0, false)).toEqual({ rms: 0, discarded: true });
  expect(step(0, false)).toEqual({ rms: 0 });
  for (let i = 0; i < 8; i++) step(0.1, true);
  const frames = step(0, false).complete!;
  expect(frames).toHaveLength(8);
  expect(frames.every((block) => block[0] < 0.2)).toBe(true);
});

it("does not produce preview recordings when interim is disabled or an utterance is ending", () => {
  const loud = new Float32Array(960).fill(0.1),
    silence = new Float32Array(960);
  for (const enabled of [true, false]) {
    const vad = new VoiceActivity(48000, 0.02, 300, enabled);
    for (let i = 0; i < 169; i++)
      expect(vad.step(loud, false, false, false).preview).toBeUndefined();
    // At 3.4 s the last block is quiet. Do not send an extra request.
    expect(vad.step(silence, false, false, false).preview).toBeUndefined();
    for (let i = 0; i < 13; i++)
      expect(vad.step(silence, false, false, false).preview).toBeUndefined();
    expect(vad.step(silence, false, false, false).complete).toHaveLength(184);
    let previews = 0;
    for (let i = 0; i < 180; i++)
      if (vad.step(loud, false, false, false).preview) previews++;
    expect(previews).toBe(enabled ? 1 : 0);
  }
});

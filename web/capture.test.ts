/// <reference types="node" />
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { VoiceActivity } from "./audioGate";

const code = readFileSync(
  new URL("../public/capture.js", import.meta.url),
  "utf-8",
);
type Worklet = {
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
};

function capture(sampleRate: number) {
  const frames: Float32Array[] = [];
  let processor!: Worklet;
  runInNewContext(code, {
    sampleRate,
    AudioWorkletProcessor: class {
      port = {
        postMessage: (frame: Float32Array) => frames.push(frame.slice()),
      };
    },
    registerProcessor: (name: string, type: new () => Worklet) => {
      expect(name).toBe("chatbob-capture");
      processor = new type();
    },
  });
  return { frames, processor };
}

it.each([16000, 44100, 48000])(
  "keeps the silence clock with no input channels at %i Hz",
  (rate) => {
    const { frames, processor } = capture(rate);
    const gate = new VoiceActivity(rate, 0.028, 450, false);
    // Firefox may omit muted channels instead of sending zero-valued samples.
    // Simulate uneven blocks with silence before and after a short phrase.
    const push = (n: number, loud: boolean) => {
      while (n > 0) {
        const length = Math.min(128, n);
        const output = new Float32Array(length);
        const input = loud ? [new Float32Array(length).fill(0.35)] : [];
        processor.process([input], [[output]]);
        expect(output.some(Boolean)).toBe(false);
        n -= length;
      }
    };
    push(rate / 10, false);
    push(rate * 0.3, true);
    push(rate * 0.6, false);
    expect(frames).toHaveLength(50);
    expect(frames.every((frame) => frame.length === rate / 50)).toBe(true);
    const events = frames.map((frame) => gate.step(frame, false, false, false));
    expect(events.filter((event) => event.onset)).toHaveLength(1);
    expect(events.filter((event) => event.complete)).toHaveLength(1);
    expect(events.at(-1)?.rms).toBe(0);
  },
);

it("carries a partial input frame through a silent block without replaying it", () => {
  const { frames, processor } = capture(16000);
  const input = new Float32Array(181).fill(0.25);
  processor.process([[input]], [[new Float32Array(181)]]);
  processor.process([[]], [[new Float32Array(139)]]);
  expect(frames).toHaveLength(1);
  expect(frames[0].slice(0, 181).every((n) => n === 0.25)).toBe(true);
  expect(frames[0].slice(181).every((n) => n === 0)).toBe(true);
});

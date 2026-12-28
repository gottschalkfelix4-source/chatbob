import { describe, expect, it, vi } from "vitest";
import { VoiceActivity } from "./audioGate";
import { pcm24, Recording, RealtimeOutput } from "./realtimeAudio";

describe("Realtime 24 kHz mono transport", () => {
  it("converts only finite samples and clips to signed little-endian PCM", () => {
    for (const n of [320, 480, 882, 960, 1920]) {
      const frame = new Float32Array(n).fill(0.25),
        pcm = pcm24(frame);
      expect(pcm.byteLength).toBe(960);
      const view = new DataView(pcm);
      for (const i of [0, 2, 478, 958])
        expect(view.getInt16(i, true)).toBe(8192);
    }
    const frame = new Float32Array(480);
    frame.set([-3, 3, NaN, 0.5]);
    expect([...new Int16Array(pcm24(frame)).slice(0, 4)]).toEqual([
      -32768, 32767, 0, 16384,
    ]);
  });
  it("keeps the initial consonant and sends it only once even with late readiness", () => {
    const stepper = new VoiceActivity(48000, 0.03, 300),
      clip = new Recording(),
      socket = { send: vi.fn() };
    for (let i = 0; i < 35; i++) {
      const samples = new Float32Array(960).fill(i >= 10 && i < 20 ? 0.3 : 0);
      const hit = stepper.step(samples, false, false, false);
      if (hit.started) hit.started.forEach((frame) => clip.append(frame));
      else if (clip.frames) clip.append(samples);
      if (hit.complete) clip.complete = true;
      if (i > 22) clip.flush(socket);
    }
    clip.flush(socket);
    expect(socket.send).toHaveBeenCalledTimes(34);
    expect(socket.send).toHaveBeenLastCalledWith("commit");
    const sent = socket.send.mock.calls
      .slice(0, -1)
      .map(([packet]) => new Int16Array(packet)[0]);
    expect(sent.filter(Boolean)).toHaveLength(10);
  });
  it("measures audible time without counting queued output and ignores late onended", () => {
    const stop = vi.fn(),
      drained = vi.fn();
    const ctx = {
      currentTime: 12,
      createBuffer: () => ({
        getChannelData: () => new Float32Array(2400),
        duration: 0.1,
      }),
      createBufferSource: () => ({
        connect: vi.fn(),
        start: vi.fn(),
        stop,
        disconnect: vi.fn(),
        onended: null,
      }),
    };
    const out = new RealtimeOutput(ctx as unknown as AudioContext, drained);
    out.append(new ArrayBuffer(4800));
    out.append(new ArrayBuffer(4800));
    expect(out.elapsed).toBe(0);
    ctx.currentTime = 12.068;
    out.stop();
    expect(out.elapsed).toBe(50);
    expect(stop).toHaveBeenCalledTimes(2);
    ctx.currentTime = 15;
    expect(out.playing).toBe(false);
    expect(out.elapsed).toBe(50);
    expect(drained).not.toHaveBeenCalled();
  });
});

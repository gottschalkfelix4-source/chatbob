import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MicrophoneLimit } from "./voiceSafety";

function setup() {
  const warn = vi.fn(),
    expire = vi.fn(),
    playing = vi.fn(() => false);
  const limit = new MicrophoneLimit(warn, expire, playing);
  return { warn, expire, playing, limit };
}

describe("Mikrofonschutz", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("warns before shutting down, and ignores late extensions", () => {
    const { limit, warn, expire } = setup();
    vi.advanceTimersByTime(100_000);
    expect(warn).toHaveBeenLastCalledWith(20);
    vi.advanceTimersByTime(20_000);
    expect(limit.active).toBe(false);
    expect(limit.activity(true)).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(expire).toHaveBeenCalledTimes(1);
  });
  it("gives a single grace period to a final sentence, not indefinite noise", () => {
    const { limit, expire } = setup();
    vi.advanceTimersByTime(100_000);
    limit.onset();
    vi.advanceTimersByTime(50_000);
    limit.onset();
    vi.advanceTimersByTime(10_000);
    expect(expire).toHaveBeenCalledTimes(1);
  });
  it("never extends the hard stop with just output or transcripts", () => {
    const { limit, playing, warn, expire } = setup();
    playing.mockReturnValue(true);
    vi.advanceTimersByTime(1_180_000);
    limit.activity();
    expect(warn).toHaveBeenLastCalledWith(20);
    vi.advanceTimersByTime(20_000);
    expect(expire).toHaveBeenCalledTimes(1);
  });
  it("extends with a deliberate action and releases the watchdog on hang-up", () => {
    const { limit, warn, expire, playing } = setup();
    playing.mockReturnValue(true);
    vi.advanceTimersByTime(1_182_000);
    expect(limit.activity(true)).toBe(true);
    expect(warn).toHaveBeenLastCalledWith(0);
    vi.advanceTimersByTime(25_000);
    expect(limit.active).toBe(true);
    limit.stop();
    vi.advanceTimersByTime(1_300_000);
    expect(expire).not.toHaveBeenCalled();
    expect(limit.active).toBe(false);
  });
  it("never accepts a new activity after the wall clock has jumped past the limit", () => {
    const { limit, expire } = setup();
    vi.setSystemTime(Date.now() + 180_000);
    expect(limit.active).toBe(false);
    expect(limit.activity(true)).toBe(false);
    vi.advanceTimersByTime(500);
    expect(expire).toHaveBeenCalledTimes(1);
  });
});

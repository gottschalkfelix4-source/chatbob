import { afterEach, expect, test, vi } from "vitest";
import type { Msg } from "./api";
import { watchMessage } from "./messageStream";
class Feed extends EventTarget {
  static streams: Feed[] = [];
  closed = false;
  onerror?: () => void;
  onmessage?: (e: MessageEvent<string>) => void;
  constructor(public address: string) {
    super();
    Feed.streams.push(this);
    this.addEventListener("message", (e) =>
      this.onmessage?.(e as MessageEvent<string>),
    );
  }
  post(data: unknown, type = "message") {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
  close() {
    this.closed = true;
  }
}
const original = {
  id: "m",
  chat: "c",
  seq: 10,
  text: "Eins",
  state: "running",
  meta: {},
} as Msg;
function watch() {
  vi.useFakeTimers();
  const browser = new EventTarget();
  const network = { onLine: true };
  vi.stubGlobal("window", browser);
  vi.stubGlobal("navigator", network);
  vi.stubGlobal("EventSource", Feed);
  Feed.streams = [];
  const update = vi.fn(),
    revoked = vi.fn(),
    lost = vi.fn(),
    transport = vi.fn();
  const stop = watchMessage("/one", original, update, revoked, lost, transport);
  return {
    browser,
    network,
    update,
    revoked,
    lost,
    transport,
    stop,
    feeds: Feed.streams,
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
test("requires a fresh full snapshot before applying deltas on a reconnected stream", () => {
  const { update, feeds, revoked, transport, lost } = watch();
  feeds[0].post(original);
  feeds[0].post({ id: "m", base: 10, seq: 11, append: " Zwei" }, "delta");
  expect(update.mock.lastCall?.[0].text).toBe("Eins Zwei");
  feeds[0].post({ id: "m", base: 12, seq: 13, append: " Vier" }, "delta");
  expect(feeds[0].closed).toBe(true);
  feeds[0].post({ ...original, state: "done", seq: 19 });
  feeds[0].dispatchEvent(new Event("revoked"));
  feeds[0].onerror?.();
  expect(revoked).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(250);
  feeds[1].post(original);
  expect(feeds[1].closed).toBe(true);
  vi.advanceTimersByTime(500);
  feeds[2].post({ id: "m", base: 11, seq: 12, append: " Drei" }, "delta");
  expect(feeds[2].closed).toBe(true);
  vi.advanceTimersByTime(1000);
  feeds[3].post({
    ...original,
    seq: 13,
    text: "Eins Zwei Drei Vier",
    state: "done",
  });
  expect(feeds.map((f) => f.address)).toEqual(Array(4).fill("/one"));
  expect(feeds.every((f) => f.closed)).toBe(true);
  expect(lost).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls).toEqual([[true], [false]]);
  expect(update).toHaveBeenCalledTimes(3);
  expect(update.mock.lastCall?.[0].state).toBe("done");
});
test("offline and online never start parallel requests, revocation is terminal", () => {
  const { browser, network, update, feeds, revoked, transport } = watch();
  network.onLine = false;
  browser.dispatchEvent(new Event("offline"));
  expect(feeds[0].closed).toBe(true);
  vi.advanceTimersByTime(15000);
  expect(feeds).toHaveLength(1);
  network.onLine = true;
  browser.dispatchEvent(new Event("online"));
  browser.dispatchEvent(new Event("online"));
  expect(feeds).toHaveLength(2);
  expect(transport.mock.calls).toEqual([[true]]);
  feeds[1].dispatchEvent(new Event("revoked"));
  feeds[1].post(original);
  browser.dispatchEvent(new Event("online"));
  expect(feeds).toHaveLength(2);
  expect(feeds[1].closed).toBe(true);
  expect(revoked).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
});
test("restricted snapshots supersede earlier content, malformed and cross-chat frames do not", () => {
  const { update, feeds } = watch();
  feeds[0].post({ ...original, chat: "other" });
  expect(feeds[0].closed).toBe(true);
  vi.advanceTimersByTime(250);
  feeds[1].post({ ...original, meta: null });
  vi.advanceTimersByTime(500);
  feeds[2].post({ ...original, state: "restricted", seq: 0, text: "" });
  expect(feeds[2].closed).toBe(true);
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.lastCall?.[0].state).toBe("restricted");
});
test("cleanup cancels pending recovery and stale callbacks", () => {
  const { feeds, browser, stop, update } = watch();
  feeds[0].onerror?.();
  stop();
  vi.advanceTimersByTime(9000);
  browser.dispatchEvent(new Event("online"));
  feeds[0].post(original);
  expect(feeds).toHaveLength(1);
  expect(update).not.toHaveBeenCalled();
});

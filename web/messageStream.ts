import type { Msg } from "./api";

export type Part = { id: string; base: number; seq: number; append: string };

// A connection owns its base, independently of any simultaneous chat refetch.
// Never append to the wrong generation or attempt to infer missing text.
export function appendPart(previous: Msg | undefined, part: Part): Msg | null {
  if (
    !previous ||
    previous.id !== part.id ||
    previous.state !== "running" ||
    !Number.isSafeInteger(part.seq) ||
    !Number.isSafeInteger(part.base) ||
    typeof part.append !== "string"
  )
    return null;
  if (part.seq <= previous.seq) return previous;
  if (part.base !== previous.seq) return null;
  return { ...previous, seq: part.seq, text: previous.text + part.append };
}

export function watchMessage(
  address: string,
  msg: Msg,
  update: (next: Msg) => void,
  revoked: () => void,
  disconnected: () => void,
  transport?: (reconnecting: boolean) => void,
) {
  let stream: EventSource | undefined;
  let previous: Msg | undefined;
  let highest = msg.seq;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout>;
  let wait = 250;
  let interrupted = false;

  function retire() {
    clearTimeout(retry);
    const source = stream;
    stream = undefined;
    previous = undefined;
    source?.close();
  }
  function stop() {
    stopped = true;
    window.removeEventListener("offline", reconnect);
    window.removeEventListener("online", resume);
    retire();
  }

  function reconnect() {
    if (stopped) return;
    // Own the retry timer. Closing even a CONNECTING EventSource prevents
    // a parallel native retry while the browser is coming back online.
    retire();
    if (!interrupted) {
      interrupted = true;
      transport?.(true);
      disconnected();
    }
    if (navigator.onLine === false) return;
    retry = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 8000);
  }
  function resume() {
    if (!stopped && !stream) {
      clearTimeout(retry);
      connect();
    }
  }

  function consume(event: MessageEvent<string>) {
    if (stopped || !stream || event.target !== stream) return;
    let next: Msg | null;
    try {
      const data = JSON.parse(event.data);
      next = event.type === "delta" ? appendPart(previous, data) : data;
    } catch {
      return reconnect();
    }
    if (
      !next ||
      next.id !== msg.id ||
      next.chat !== msg.chat ||
      !Number.isSafeInteger(next.seq) ||
      typeof next.text !== "string" ||
      !next.meta ||
      typeof next.meta !== "object" ||
      Array.isArray(next.meta) ||
      ![
        "waiting",
        "running",
        "done",
        "stopped",
        "interrupted",
        "failed",
        "restricted",
      ].includes(next.state)
    )
      return reconnect();
    if (next.state !== "restricted" && next.seq < highest) return reconnect();
    if (next === previous) return;
    // A successful HTTP handshake alone is not a recovered answer.
    // Wait for the full, freshly authorized snapshot of this generation.
    if (interrupted) {
      interrupted = false;
      transport?.(false);
    }
    highest = next.seq;
    wait = 250;
    previous = next;
    if (next.state !== "waiting" && next.state !== "running") stop();
    update(next);
  }

  function connect() {
    if (stopped || stream) return;
    if (navigator.onLine === false) return reconnect();
    const source = (stream = new EventSource(address));
    source.onmessage = consume;
    source.addEventListener("delta", consume as EventListener);
    source.addEventListener("revoked", () => {
      if (stopped || source !== stream) return;
      stop();
      revoked();
    });
    source.onerror = () => {
      if (!stopped && source === stream) reconnect();
    };
  }
  window.addEventListener("offline", reconnect);
  window.addEventListener("online", resume);
  connect();
  return stop;
}

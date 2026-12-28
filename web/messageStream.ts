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
) {
  let stream: EventSource;
  let previous: Msg | undefined;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout>;
  let wait = 250;

  function stop() {
    stopped = true;
    clearTimeout(retry);
    stream.close();
    previous = undefined;
  }

  function reconnect() {
    stream.close();
    previous = undefined;
    clearTimeout(retry);
    if (!stopped) {
      retry = setTimeout(connect, wait);
      wait = Math.min(wait * 2, 8000);
    }
  }

  function consume(event: MessageEvent<string>) {
    if (stopped || event.target !== stream) return;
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
      typeof next.text !== "string"
    )
      return reconnect();
    if (next === previous) return;
    wait = 250;
    previous = next;
    if (next.state !== "waiting" && next.state !== "running") stop();
    update(next);
  }

  function connect() {
    if (stopped) return;
    const source = (stream = new EventSource(address));
    source.onopen = () => {
      if (source === stream) previous = undefined;
    };
    source.onmessage = consume;
    source.addEventListener("delta", consume as EventListener);
    source.addEventListener("revoked", () => {
      if (stopped || source !== stream) return;
      stop();
      revoked();
    });
    source.onerror = () => {
      if (stopped || source !== stream) return;
      // EventSource retries network failures itself. A permanent close
      // (e.g. gateway restart) also needs a fresh authenticated GET.
      if (source.readyState === EventSource.CLOSED) reconnect();
      disconnected();
    };
  }
  connect();
  return stop;
}

import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Msg } from "./api";
import {
  rememberLine,
  restoreLine,
  type ReadingPosition,
} from "./readingPosition";

/** Only this window's newly sent turns animate on mount. History is always immediate. */
const turns = new Map<string, number>();
export function markTurn(question: string, answers: string[]) {
  const now = performance.now();
  for (const key of [question, ...answers]) turns.set(key, now);
  for (const [key, at] of turns)
    if (now - at > 20000 || turns.size > 48) turns.delete(key);
}
export function newTurn(id: string) {
  return performance.now() - (turns.get(id) ?? -Infinity) < 6000;
}
export function reduceMotion() {
  return (
    matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden
  );
}

const splitter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;
export function nextBoundary(text: string, start: number, size: number) {
  if (size <= 0 || start >= text.length) return start;
  let proposed = Math.min(text.length, start + size);
  // When a whole short marker has arrived together, reveal it in a single
  // frame. Never invent delimiters on an unfinished or interrupted stream.
  // Work is constant even for very large replies and single-line code.
  if (proposed < text.length) {
    const from = Math.max(0, proposed - 80);
    const nearby = text.slice(from, proposed + 80);
    for (const hit of nearby.matchAll(
      /(?:^|\n) {0,3}(?:[#]{1,6}[ \t]+[^\r\n]|(?:~{3,16}|\x60{3,16})[a-zA-Z0-9_+#-]{0,34})|\*\*[^*\r\n]{1,36}\*\*|\x60[^\x60\r\n]{1,36}\x60/g,
    )) {
      const at = from + hit.index;
      if (at < proposed && proposed < at + hit[0].length) {
        proposed = at + hit[0].length;
        break;
      }
    }
  }
  if (proposed === text.length) return proposed;
  const window = text.slice(start, Math.min(text.length, proposed + 96));
  if (!splitter) {
    const first = text.charCodeAt(proposed - 1);
    return proposed + Number(first >= 0xd800 && first <= 0xdbff);
  }
  const cluster = splitter.segment(window).containing(proposed - start - 1);
  return cluster ? start + cluster.index + cluster.segment.length : proposed;
}

/** Use the actual SSE snapshot as the upper bound. Never delay cancellation, revocation or reload. */
export function useStreamText(m: Msg, busy: boolean) {
  const animate =
    m.role === "assistant" && !m.meta.edit && (busy || m.state === "done");
  const [shown, show] = useState(() =>
    animate && newTurn(m.id) && !reduceMotion() ? 0 : m.text.length,
  );
  const progress = useRef(shown),
    incoming = useRef(m.text),
    done = useRef(!busy);
  const frame = useRef<number>(0),
    previous = useRef(0),
    remainder = useRef(0),
    drain = useRef(0);
  const changed = !m.text.startsWith(incoming.current.slice(0, shown));
  // Consume the local mark on the first committed mount, not in render.
  // Going back to a branch must never replay a finished answer as live.
  useLayoutEffect(() => {
    turns.delete(m.id);
  }, [m.id]);
  useLayoutEffect(() => {
    incoming.current = m.text;
    done.current = !busy;
    const complete = () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      previous.current = 0;
      remainder.current = 0;
      progress.current = incoming.current.length;
      show(progress.current);
    };
    if (!animate || changed || reduceMotion()) {
      complete();
      return;
    }
    if (progress.current >= m.text.length) return;
    if (!busy && !drain.current) drain.current = performance.now() + 350;
    const step = (now: number) => {
      const text = incoming.current,
        behind = text.length - progress.current;
      if (
        behind <= 0 ||
        document.hidden ||
        (done.current && now >= drain.current)
      ) {
        complete();
        return;
      }
      const dt = previous.current
        ? Math.min(55, Math.max(1, now - previous.current))
        : 16;
      previous.current = now;
      const speed = Math.max(
        0.065,
        behind / 165,
        done.current ? behind / Math.max(12, drain.current - now) : 0,
      );
      const distance = speed * dt + remainder.current;
      const count = Math.floor(distance);
      remainder.current = distance - count;
      if (count) {
        progress.current = nextBoundary(text, progress.current, count);
        show(progress.current);
      }
      if (progress.current >= text.length) {
        frame.current = 0;
        previous.current = 0;
        return;
      }
      frame.current = requestAnimationFrame(step);
    };
    if (!frame.current) frame.current = requestAnimationFrame(step);
  }, [m.text, busy, animate, changed]);
  const watching = animate && (busy || shown < m.text.length);
  useLayoutEffect(() => {
    const skip = () => {
      if (
        document.hidden ||
        matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        progress.current = incoming.current.length;
        show(progress.current);
      }
    };
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    if (watching) {
      document.addEventListener("visibilitychange", skip);
      mq.addEventListener("change", skip);
    }
    return () => {
      mq.removeEventListener("change", skip);
      document.removeEventListener("visibilitychange", skip);
    };
  }, [watching]);
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );
  if (!animate || changed) return m.text;
  return m.text.slice(0, shown);
}

/** Finish following a growing response smoothly without moving readers who scrolled back. */
export function useFollow(
  ref: RefObject<HTMLDivElement | null>,
  chat: string | undefined,
  leaf: string | undefined,
  ready: boolean,
) {
  const [bottom, set] = useState(true);
  const following = useRef(true);
  const frame = useRef(0);
  const previous = useRef(0);
  const instant = useRef(false);
  const bookmark = useRef<ReadingPosition | undefined>(undefined);
  const measured = useRef(0);
  function follow(value: boolean) {
    following.current = value;
    if (value) bookmark.current = undefined;
    if (!value) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    }
    set(value);
  }
  function advance() {
    frame.current = 0;
    const el = ref.current;
    if (!el || !following.current) return;
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (gap <= 0) return;
    const jump =
      instant.current || reduceMotion() || gap > el.clientHeight * 0.8;
    el.scrollTop += jump ? gap : Math.ceil(0.26 * gap);
    instant.current = false;
    previous.current = el.scrollTop;
    if (gap > 1 && !jump) frame.current = requestAnimationFrame(advance);
  }
  function latest() {
    follow(true);
    if (!frame.current) frame.current = requestAnimationFrame(advance);
  }
  useLayoutEffect(() => {
    follow(true);
    instant.current = true;
    previous.current = 0;
    advance();
    const el = ref.current;
    if (!el || !ready || !el.firstElementChild) return;
    measured.current = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== measured.current) {
        measured.current = el.clientWidth;
        if (!following.current && el.clientWidth) {
          restoreLine(el, bookmark.current);
          previous.current = el.scrollTop;
        }
      }
      if (following.current && !frame.current)
        frame.current = requestAnimationFrame(advance);
    });
    observer.observe(el.firstElementChild);
    observer.observe(el);
    return () => {
      observer.disconnect();
      bookmark.current = undefined;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [chat, leaf, ready]);
  const scroll = () => {
    const el = ref.current;
    if (!el || !el.clientHeight || el.clientWidth !== measured.current) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (el.scrollTop < previous.current - 1 && gap > 3) follow(false);
    else if (gap < 3) follow(true);
    if (!following.current) bookmark.current = rememberLine(el);
    previous.current = el.scrollTop;
  };
  return { bottom, near: follow, scroll, latest };
}

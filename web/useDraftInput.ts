import { useLayoutEffect, useRef, useState } from "react";
import type { Obj } from "./api";

export type ApplyDraft = (op: Obj, previous?: Obj, cancel?: boolean) => void;
export type FieldActivity = (typing: boolean) => void;

type Session = {
  initial: string;
  sent?: Obj;
  pending?: string;
  timer?: number;
  first?: number;
};

// Keep raw input and the caret local. A preview may normalize values or be
// several keystrokes behind. Only replace the last operation of this field's
// current focus session, never another edit or a different user's draft.
export function useDraftInput(
  value: string,
  operation: (text: string) => Obj,
  apply: ApplyDraft,
  activity: FieldActivity,
) {
  const [text, type] = useState(value);
  const session = useRef<Session | null>(null);
  const latest = useRef({ operation, apply, activity });
  useLayoutEffect(() => {
    latest.current = { operation, apply, activity };
  });
  useLayoutEffect(() => {
    if (!session.current) type(value);
  }, [value]);

  function flush() {
    const s = session.current;
    if (!s || s.pending === undefined) return;
    window.clearTimeout(s.timer);
    s.first = undefined;
    const updated = s.pending;
    s.pending = undefined;
    const fn = latest.current;
    fn.activity(false);
    if (updated === s.initial) {
      if (s.sent) fn.apply(s.sent, s.sent, true);
      s.sent = undefined;
      return;
    }
    const next = fn.operation(updated);
    fn.apply(next, s.sent);
    s.sent = next;
  }

  useLayoutEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      flush();
    };
  }, []);

  function change(updated: string) {
    type(updated);
    const s: Session = (session.current ??= { initial: value });
    if (s.pending === undefined) activity(true);
    s.pending = updated;
    window.clearTimeout(s.timer);
    const now = performance.now();
    s.first ??= now;
    s.timer = window.setTimeout(
      flush,
      Math.min(380, Math.max(0, 2200 - (now - s.first))),
    );
  }

  function cancel() {
    const s = session.current;
    if (s) {
      type(s.initial);
      s.pending = s.initial;
      flush();
      session.current = null;
    }
  }

  function blur() {
    flush();
    session.current = null;
  }

  return { text, change, blur, cancel };
}

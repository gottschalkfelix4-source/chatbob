import { useEffect, useRef, useState } from "react";
import { ApiError, call, put, t, url, type Obj } from "./api";

type Pending = { slot: string; payload: Obj; conflict?: boolean };
type Ticket = { actor: string; slot: string; stamp: string | null };

// Keep draft text out of localStorage and IndexedDB. A retry is always scoped
// to the same account, chat and branch. No retry path can call /send.
export function useComposerDraft(actor: string, slot: string) {
  const tokens = useRef(new Map<string, Ticket>());
  const writes = useRef(Promise.resolve());
  const pending = useRef(new Map<string, Pending>());
  const [notice, show] = useState<Pending>();
  const current = useRef(slot);
  current.current = slot;

  function accept(key: string, data: Obj) {
    tokens.current.set(key, { actor, slot: key, stamp: data._etag ?? null });
    pending.current.delete(key);
    show((prev) => (prev?.slot === key ? undefined : prev));
  }

  async function remote(key: string) {
    await writes.current;
    return call<Obj>(key + "?actor=" + encodeURIComponent(actor));
  }

  async function open(key: string) {
    const data = await remote(key);
    if (current.current !== key) return data;
    const prior = pending.current.get(key);
    if (prior && Object.keys(prior.payload).length) {
      // Preserve a local edit on branch switches. Don't revive cached names
      // or permissions of attachments which the server hasn't rechecked.
      if ((tokens.current.get(key)?.stamp ?? null) !== (data._etag ?? null))
        prior.conflict = true;
      show(prior);
      const available = new Map((data.files || []).map((r: Obj) => [r.id, r]));
      const files = (prior.payload.files || [])
        .map((r: Obj) => {
          const match = available.get(r.id) as Obj | undefined;
          return match && match.rev === r.rev
            ? { ...r, name: match.name }
            : undefined;
        })
        .filter(Boolean);
      return { ...prior.payload, files };
    }
    accept(key, data);
    return data;
  }

  function updateDraft(key: string, payload: Obj, leaving = false) {
    const item: Pending = { slot: key, payload };
    pending.current.set(key, item);
    writes.current = writes.current
      .then(async () => {
        if (pending.current.get(key) !== item) return;
        const ticket = tokens.current.get(key);
        if (ticket && ticket.actor !== actor) return;
        const data = {
          ...payload,
          _owner: actor,
          _ifMatch: ticket?.stamp ?? null,
        };
        const body = leaving ? JSON.stringify(data) : "";
        let result: Obj;
        if (leaving && new Blob([body]).size < 60000) {
          const response = await fetch(url(key), {
            method: "PUT",
            body,
            keepalive: true,
            cache: "no-store",
            headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
          });
          if (!response.ok)
            throw new ApiError(
              response.status,
              t(
                "Entwurf konnte nicht gesichert werden.",
                "Could not save draft.",
              ),
            );
          result = await response.json();
        } else result = await put(key, data);
        tokens.current.set(key, {
          actor,
          slot: key,
          stamp: result._etag ?? null,
        });
        if (pending.current.get(key) === item) {
          pending.current.delete(key);
          show((prev) => (prev?.slot === key ? undefined : prev));
        }
      })
      .catch((e) => {
        if (pending.current.get(key) !== item) return;
        item.conflict = e.status === 409;
        // A stale cleanup after a successful send must leave another window's
        // draft intact. There is no local user text in the cleanup request.
        if (
          item.conflict &&
          !Object.keys(payload).length &&
          current.current !== key
        ) {
          pending.current.delete(key);
          return;
        }
        if (current.current === key) show(item);
      });
    return writes.current;
  }

  function retry() {
    if (
      notice &&
      notice.slot === slot &&
      !notice.conflict &&
      pending.current.get(slot) === notice
    )
      void updateDraft(slot, notice.payload);
  }

  useEffect(() => {
    if (!notice || notice.slot !== slot) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.get(slot) !== notice) return;
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("online", retry);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("beforeunload", warn);
    };
  }, [notice, slot]);

  return {
    open,
    remote,
    accept,
    updateDraft,
    retry,
    notice: notice?.slot === slot ? notice : undefined,
  };
}

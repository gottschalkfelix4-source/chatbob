import { useEffect, useRef, useState } from "react";
import { ApiError, call, t, url, type Obj } from "./api";

export interface Offer {
  ticket: string;
  url: string;
  expires: number;
  method: "POST" | "GET";
  kind: string;
  type: string;
  size: number;
  fields: string[];
  cookies: boolean;
  account: boolean;
  asset: boolean;
}
interface Session {
  id: string;
  width: number;
  height: number;
  host: string;
  expires: number;
  idle: number;
  paused: boolean;
  steps: number;
  limit: number;
  bytes: number;
  maxBytes: number;
}
export interface BrowserView {
  editable: boolean;
  secret: boolean;
  focus: string;
  visible: {
    label: string;
    tag: string;
    x: number;
    y: number;
    action: boolean;
  }[];
}
interface Output {
  session: Session;
  url: string;
  image?: string;
  view?: BrowserView;
  generation: number;
  requests: Offer[];
  blocked: number;
  warnings: { key: string; limit: string }[];
  status?: number[];
  stale?: boolean;
}

function endRemote(id: string) {
  void fetch(url("browser/sessions/" + id), {
    method: "DELETE",
    headers: { "X-Chatbob": "1" },
    cache: "no-store",
    keepalive: true,
  }).catch(() => {});
}

// Session frames, browser URLs and credentials never enter the shared query cache.
export function useBrowserSession(active: (value: boolean) => void) {
  const [frame, setFrame] = useState<Output>();
  const [error, setError] = useState<unknown>();
  const [busy, wait] = useState(false);
  const [hidden, hide] = useState(false);
  const [status, record] = useState<number[]>([]);
  const live = useRef<Output | undefined>(undefined);
  const queue = useRef<Promise<void> | undefined>(undefined);
  const epoch = useRef(0);
  const working = useRef(false);
  const mounted = useRef(false);

  function dispose() {
    epoch.current++;
    const current = live.current;
    live.current = undefined;
    queue.current = undefined;
    working.current = false;
    if (current) endRemote(current.session.id);
  }
  function end() {
    dispose();
    setFrame(undefined);
    record([]);
    wait(false);
    hide(false);
    setError(undefined);
    active(false);
  }
  async function send(
    kind: "start" | "control" | "decision",
    body: Obj,
    quiet = false,
  ) {
    if (!mounted.current || working.current || (quiet && queue.current)) return;
    const turn = epoch.current;
    if (!quiet) {
      working.current = true;
      wait(true);
      setError(undefined);
      if (kind === "start") active(true);
    }
    const previous = queue.current;
    const run = async () => {
      await previous;
      if (turn !== epoch.current) return;
      const before = live.current;
      if (kind !== "start" && !before) return;
      const path =
        kind === "start"
          ? "browser/interactive"
          : "browser/sessions/" + before!.session.id + "/" + kind;
      try {
        const result = await call<Output>(path, "POST", body);
        if (turn !== epoch.current) {
          if (kind === "start") endRemote(result.session.id);
          return;
        }
        if (
          !result.image &&
          before &&
          result.url &&
          before.generation === result.generation &&
          !result.session.paused
        )
          result.image = before.image;
        if (result.status) record(result.status);
        if (result.stale)
          setError(
            t(
              "Die Seite hat sich geändert. Das gewünschte Feld erneut wählen.",
              "The page changed. Select the field again.",
            ),
          );
        live.current = result;
        setFrame(result);
      } catch (err) {
        if (turn !== epoch.current) return;
        if (
          kind !== "control" ||
          !(err instanceof ApiError) ||
          ![409, 422].includes(err.status) ||
          quiet ||
          body.action === "pause"
        )
          end();
        setError(err);
      }
    };
    const pending = run();
    queue.current = pending;
    try {
      await pending;
    } finally {
      if (queue.current === pending) queue.current = undefined;
      if (turn === epoch.current && !quiet) {
        working.current = false;
        wait(false);
      }
      if (
        turn === epoch.current &&
        !queue.current &&
        document.hidden &&
        live.current &&
        !live.current.session.paused
      )
        void send("control", { action: "pause" });
    }
  }

  useEffect(() => {
    mounted.current = true;
    const privacy = () => {
      hide(document.hidden);
      if (
        document.hidden &&
        live.current &&
        !live.current.session.paused &&
        !working.current
      )
        void send("control", { action: "pause" });
      else if (!document.hidden && live.current && !working.current)
        void send("control", { action: "screen", fresh: true }, true);
    };
    const pageExit = () => end();
    document.addEventListener("visibilitychange", privacy);
    window.addEventListener("pagehide", pageExit);
    window.addEventListener("bob:exit", pageExit);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", pageExit);
      window.removeEventListener("bob:exit", pageExit);
      document.removeEventListener("visibilitychange", privacy);
      dispose();
      active(false);
    };
  }, []);
  useEffect(() => {
    if (!frame) return;
    const expiry = Math.min(frame.session.expires, frame.session.idle);
    const stop = window.setTimeout(
      () => {
        end();
        setError(
          t(
            "Sitzungszeit abgelaufen. Das Profil wurde verworfen.",
            "Time expired. The profile was discarded.",
          ),
        );
      },
      Math.max(0, expiry - Date.now()),
    );
    const timer = window.setInterval(
      () => {
        void send(
          "control",
          { action: "screen", fresh: !live.current?.image },
          true,
        );
      },
      frame.session.paused ? 9000 : frame.requests.length ? 1900 : 1150,
    );
    return () => {
      window.clearTimeout(stop);
      window.clearInterval(timer);
    };
  }, [
    frame?.session.id,
    frame?.session.paused,
    frame?.session.idle,
    !!frame?.requests.length,
  ]);

  function start(body: Obj) {
    return send("start", body);
  }
  function control(action: string, params: Obj = {}) {
    return send("control", {
      action,
      generation: frame?.generation,
      ...params,
    });
  }
  function decide(items: Offer[], approve: boolean) {
    return send("decision", { tickets: items.map((r) => r.ticket), approve });
  }
  return { frame, busy, error, hidden, status, start, end, control, decide };
}

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { call, t, type Obj } from "./api";
import { Issue } from "./ui";

// Source excerpts never enter the query cache or browser storage. Returning from
// another tab asks the server for the current access decision again.
export default function SourceRead({
  path,
  children,
}: {
  path: string;
  children: (data: Obj, verify: () => Promise<Obj | undefined>) => ReactNode;
}) {
  const request = useRef<AbortController | null>(null);
  const [state, set] = useState<{ path: string; data?: Obj; error?: Error }>();
  const load = useCallback(async () => {
    request.current?.abort();
    const ctrl = new AbortController();
    request.current = ctrl;
    try {
      const data = await call<Obj>(path, "GET", undefined, ctrl.signal);
      if (!ctrl.signal.aborted) {
        set({ path, data });
        return data;
      }
    } catch (e) {
      if (!ctrl.signal.aborted) set({ path, error: e as Error });
    }
  }, [path]);
  useEffect(() => {
    function refresh() {
      request.current?.abort();
      set(undefined);
      if (!document.hidden) void load();
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.current?.abort();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  if (state?.path !== path)
    return (
      <p role="status">{t("Belege werden geprüft …", "Checking sources…")}</p>
    );
  if (state.error || !state.data)
    return (
      <div className="stack">
        {state.error && <Issue error={state.error} />}
        <button type="button" onClick={() => void load()}>
          {t("Erneut prüfen", "Check again")}
        </button>
      </div>
    );
  return children(state.data, load);
}

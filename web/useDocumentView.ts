import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { cache, call, t, type Item, type Obj, type Ref } from "./api";
import { deniedStatus, signalFileAccess } from "./FileAccess";

// A previously opened tab can outlive a project grant. Recheck access on
// activation without remounting its editor, losing scroll or re-parsing a PDF.
export function useDocumentView(file: Ref, actor: string, active: boolean) {
  const path = "files/" + file.id;
  const view = path + "/view?rev=" + file.rev;
  const query = useQuery<Obj, Error>({
    queryKey: [view, actor],
    queryFn: async ({ signal }) => {
      const data = await call<Obj>(view, "GET", undefined, signal);
      if (data.actor !== actor)
        throw new Error(
          t(
            "Konto gewechselt. Datei erneut öffnen.",
            "Account changed. Reopen this file.",
          ),
        );
      return data;
    },
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnMount: "always",
    networkMode: "always",
  });
  const data = query.isFetchedAfterMount ? query.data : undefined;
  const owner = data?.file?.owner;
  const [blocked, block] = useState<Error>();
  const [checking, wait] = useState(false);
  const seen = useRef(false);
  const [round, next] = useState(0);
  useLayoutEffect(() => {
    const reason = blocked || query.error;
    if (deniedStatus(reason)) signalFileAccess(actor, file, false);
    else if (!reason && owner) signalFileAccess(actor, file, true);
  }, [actor, file.id, file.rev, owner, blocked, query.error]);
  useLayoutEffect(() => {
    if (!active || !owner) return;
    let controller: AbortController | undefined;
    const foreign = owner !== actor;
    async function verify(mask: boolean) {
      if (document.hidden) return;
      if (controller && !mask) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      if (mask) wait(true);
      try {
        const item = await call<Item>(
          path +
            "/access?rev=" +
            file.rev +
            "&actor=" +
            encodeURIComponent(actor),
          "GET",
          undefined,
          signal,
        );
        if (signal.aborted) return;
        cache.setQueryData<Obj>([view, actor], (last) => {
          if (!last || last.actor !== actor) return last;
          if (last.file.rev > item.rev || last.file.updated > item.updated)
            return last;
          return { ...last, file: item };
        });
        block(undefined);
      } catch (e) {
        if (signal.aborted) return;
        if (foreign || (e as Obj).status) block(e as Error);
      } finally {
        if (!signal.aborted) {
          controller = undefined;
          wait(false);
        }
      }
    }
    const focus = () => {
      if (!document.hidden) void verify(foreign);
    };
    if (seen.current) void verify(foreign);
    seen.current = true;
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("focus", focus);
    const poll = foreign
      ? window.setInterval(() => void verify(false), 5000)
      : undefined;
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", focus);
      window.removeEventListener("focus", focus);
      window.clearInterval(poll);
      wait(false);
    };
  }, [active, actor, path, view, owner, file.rev, round]);
  return {
    data,
    checking,
    error: blocked || query.error,
    refetch: (opts?: { cancelRefetch?: boolean }) => {
      if (blocked) next((n) => n + 1);
      return query.refetch(opts);
    },
  };
}

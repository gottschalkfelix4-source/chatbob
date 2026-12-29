import { useLayoutEffect, useState } from "react";
import type { Ref } from "./api";

type Rights = { actor: string; id: string; rev: number; allowed: boolean };
const event = "bob:document-access";
export const deniedStatus = (reason: unknown) =>
  [403, 404, 409].includes(
    (reason as { status: number } | undefined)?.status ?? 0,
  );
export function signalFileAccess(actor: string, file: Ref, allowed: boolean) {
  window.dispatchEvent(
    new CustomEvent<Rights>(event, {
      detail: { actor, id: file.id, rev: file.rev, allowed },
    }),
  );
}

// Keep labels and thumbnails in sync with a denial reported by an open viewer.
// Scope this to the mounted account and file version. A failed network request
// does not revoke a right and a successful recheck restores the tab label.
export function useDeniedFiles(actor: string, file?: Ref) {
  const [denied, set] = useState<ReadonlySet<string>>(() => new Set());
  const scope = file && file.id + ":" + file.rev;
  useLayoutEffect(() => {
    function update(e: Event) {
      const data = (e as CustomEvent<Rights>).detail;
      if (data?.actor !== actor) return;
      const key = data.id + ":" + data.rev;
      if (scope && key !== scope) return;
      set((previous) => {
        if (previous.has(key) !== data.allowed) return previous;
        const next = new Set(previous);
        if (data.allowed) next.delete(key);
        else next.add(key);
        return next;
      });
    }
    window.addEventListener(event, update);
    return () => window.removeEventListener(event, update);
  }, [actor, scope]);
  return (file: Ref) => denied.has(file.id + ":" + file.rev);
}

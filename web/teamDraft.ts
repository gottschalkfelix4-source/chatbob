import { useEffect } from "react";

// Match Workspace.mayClose. Drafts stay in this tab, outside the server's shared history.
export function useTeamDraft(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    function closing(event: Event) {
      if (!(event as CustomEvent).detail) event.preventDefault();
    }
    function unload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("bob:document-close", closing);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("bob:document-close", closing);
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty]);
}

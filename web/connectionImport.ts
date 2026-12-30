export const localModelUrl = "http://text:11434/v1";
export const localModelId = "qwen3:4b-instruct-2507-q4_K_M";

type Entry = { id: string; kind: string; kindConflict?: boolean };

export function initialModelKind(entry: Entry, bundled: boolean) {
  if (entry.kindConflict) return;
  if (bundled) {
    // This pinned model is the only one supplied by the optional Compose
    // service. Its /v1/models response contains no kind or limit metadata.
    if (entry.id !== localModelId) return;
    if (entry.kind === "unknown" || entry.kind === "chat") return "bundled";
    return;
  }
  if (entry.kind === "chat") return "chat";
}

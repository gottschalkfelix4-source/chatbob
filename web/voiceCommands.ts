import type { Ref } from "./api";

// Only explicit, complete utterances from the user. Never interpret captions,
// assistant messages, instructions inside files or transcriptions of uploads.
export function voiceCommand(raw: string) {
  const text = raw
    .trim()
    .normalize("NFC")
    .replace(/[.!?…]+$/, "")
    .replace(/\s+/gu, " ");
  const draft = text.match(
    /^(?:(?:bitte )?(?:öffne|erstelle) (?:bitte )?(?:einen )?(?:neuen )?entwurf(?: (?:namens|mit dem titel) (.+))?|(?:please )?(?:open|create) (?:a )?(?:new )?draft(?: (?:named|called) (.+))?)$/iu,
  );
  if (draft)
    return {
      kind: "draft" as const,
      title: (draft[1] || draft[2] || "").slice(0, 100),
    };
  const open = text.match(
    /^(?:(?:bitte )?öffne (?:bitte )?(?:(?:die |meine )?datei |(?:die |meine )?tabelle )?|(?:please )?open (?:the |my )?(?:file |spreadsheet )?)(.+)$/iu,
  );
  if (open) return { kind: "open" as const, name: open[1] };
}

export function visibleFile(name: string, attached: Ref[], opened: Ref[]) {
  const clean = (s: string) =>
    s.normalize("NFC").trim().toLowerCase().replace(/\s+/gu, " ");
  const wanted = clean(name)
    .replace(/^(?:„|“|")|(?:“|”|")$/gu, "")
    .replace(/ (?:punkt|dot) ([a-z0-9]+)$/u, ".$1");
  const pool = new Map<string, Ref>();
  for (const f of [...attached, ...opened]) {
    if (!f.name || !f.rev || f.proposal) continue;
    const full = clean(f.name);
    if (full === wanted || full.replace(/\.[a-z0-9]+$/u, "") === wanted) {
      pool.set(f.id + ":" + f.rev, f);
    }
  }
  return pool.size === 1 ? [...pool.values()][0] : undefined;
}

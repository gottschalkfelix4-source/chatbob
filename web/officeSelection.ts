import type { Ref } from "./api";
import { wantsEdit } from "./fileFollowUp";

export type OfficeSelection = { anchor: string; editable: boolean };
type Query = { id: string; rev: number; selection?: OfficeSelection };

// Query the mounted editor synchronously. A draft can have a different
// selection from the anchor the user opened in the saved file.
export function officeSelection(file?: Ref) {
  if (!file || file.source || file.proposal) return;
  const detail: Query = { id: file.id, rev: file.rev };
  window.dispatchEvent(new CustomEvent("bob:office-selection", { detail }));
  return detail.selection;
}

const selected =
  /\b(?:markiert\w*|ausgewählt\w*|ausgewaehlt\w*|auswahl|aktuelle[nrs]? (?:zelle|absatz|bereich|zeile)|diese[nrs]? (?:zelle|absatz|bereich)|selected|selection|current (?:cell|paragraph|range)|this (?:cell|paragraph))\b/iu;

const rowNumbers = [
  "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig",
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
].flatMap((list) => list.split(" ").map((word, i) => [word, i + 1] as const));
const numbers = new Map<string, number>(rowNumbers);
const address = new RegExp(
  "(?:^|\\s)(?:zelle |cell )?([a-z]{2}(?=\\d)|[a-z])\\s*([1-9]\\d{0,4}|" +
    [...numbers.keys()].join("|") +
    ")(?=$|[\\s,.:;?!])",
  "giu",
);

// Only pin a literal cell to the visible sheet when the speaker gives
// exactly one address. Never rewrite the transcript or invent a sheet.
export function spokenTarget(
  text: string,
  file: Ref,
  cursor: OfficeSelection,
): Ref | undefined {
  const ext = file.name.split(".").at(-1)?.toLowerCase();
  if (
    !cursor.editable ||
    file.source ||
    file.proposal ||
    !ext ||
    !["xlsx", "csv", "tsv", "docx", "pptx", "txt", "md"].includes(ext)
  )
    return;
  const grid = ["xlsx", "csv", "tsv"].includes(ext);
  const wants = wantsEdit(text, grid ? "xlsx" : ext);
  if (!wants) return;
  let anchor: string | undefined;
  if (selected.test(text)) {
    if (!cursor.anchor) return;
    anchor = cursor.anchor;
  } else if (
    grid &&
    !/\b(?:blatt|arbeitsblatt|tabelle[n]?blatt|sheet|tab|bis|through|range)\b|[:!]/iu.test(
      text,
    )
  ) {
    const matches = Array.from(text.matchAll(address));
    const pos = cursor.anchor.lastIndexOf("!");
    if (matches.length === 1 && pos > 0) {
      const [, letter, n] = matches[0];
      if (/^[0-9]/.test(n) || letter.length === 1) {
        const row = numbers.get(n.toLowerCase()) ?? Number(n);
        anchor = cursor.anchor.slice(0, pos + 1) + letter.toUpperCase() + row;
      }
    }
  }
  return { id: file.id, name: file.name, rev: file.rev, ext, anchor };
}

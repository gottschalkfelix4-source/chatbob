import type { Ref } from "./api";
import { wantsEdit } from "./fileFollowUp";

export type OfficeSelection = { anchor: string; editable: boolean };
export function textAnchor(
  key: string,
  value: string,
  start: number,
  end: number,
) {
  if (start < 0 || end <= start || end > value.length) return key;
  const first = Array.from(value.slice(0, start)).length + 1;
  const last = Array.from(value.slice(0, end)).length;
  return key + " · " + first + "–" + last;
}

export function textRange(anchor: string) {
  const part = /^([\w.]+) · ([1-9]\d{0,6})–([1-9]\d{0,6})$/.exec(anchor);
  if (part && Number(part[2]) <= Number(part[3]))
    return { key: part[1], start: Number(part[2]) - 1, end: Number(part[3]) };
}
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
  /\b(?:markiert\w*|ausgewählt\w*|ausgewaehlt\w*|auswahl|aktuelle[nrs]? (?:zelle|absatz|bereich|zeile|satz|textstelle)|diese[nrs]? (?:zelle|absatz|bereich|satz|textstelle)|selected|selection|current (?:cell|paragraph|range|sentence)|this (?:cell|paragraph|sentence))\b/iu;

const rowNumbers = [
  "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig",
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
].flatMap((list) => list.split(" ").map((word, i) => [word, i + 1] as const));
const numbers = new Map<string, number>(rowNumbers);
const address = new RegExp(
  "(?:^|(?<=[\\s:]))(?:zelle |cell )?([a-z]{2}(?=\\d)|[a-z])\\s*([1-9]\\d{0,4}|" +
    [...numbers.keys()].join("|") +
    ")(?=$|[\\s,.:;?!])",
  "giu",
);

// Only qualify an unambiguous cell or contiguous range with the visible sheet.
// The server checks its boundaries, actual sheet and every proposed target.
export function referencedAnchor(
  text: string,
  file: Ref,
  cursor: OfficeSelection,
) {
  if (
    /^S\d+\.\d+\.(?:v\d+|r\d+c\d+)$/.test(cursor.anchor) &&
    /\b(?:markiert\w*|auswahl|aktuell\w*|diese\w*|selected|selection|current|this)\b/iu.test(
      text,
    )
  )
    return cursor.anchor;
  if (
    /!Diagramm [1-9]\d*$/.test(cursor.anchor) &&
    /\b(?:diagramm\w*|chart|graph|titel|title)\b/iu.test(text) &&
    !/\b[a-z]{1,3}\d+\b/iu.test(text)
  )
    return cursor.anchor;
  if (selected.test(text)) return cursor.anchor || undefined;
  const pos = cursor.anchor.lastIndexOf("!");
  if (
    !/\.(xlsx|csv|tsv)$/i.test(file.name) ||
    pos <= 0 ||
    /\b(?:blatt|arbeitsblatt|tabelle[n]?blatt|sheet|tab)\b|!\s*[a-z]+\d/iu.test(
      text,
    )
  )
    return;
  const matches = Array.from(text.matchAll(address));
  if (matches.length === 2) {
    const [a, b] = matches;
    const separator = text.slice(a.index! + a[0].length, b.index);
    if (!/^\s*(?::|bis|through|to)\s*$/iu.test(separator)) return;
  } else if (
    matches.length !== 1 ||
    /\b(?:bis|through|range)\b|\w:\w/iu.test(text)
  )
    return;
  const cells = matches.map(([, letter, n]) => {
    const row = numbers.get(n.toLowerCase()) ?? Number(n);
    return letter.toUpperCase() + row;
  });
  return cursor.anchor.slice(0, pos + 1) + cells.join(":");
}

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
  const point =
    ext === "pptx" &&
    /^S\d+\.\d+\.(?:v\d+|r\d+c\d+)$/.test(cursor.anchor) &&
    referencedAnchor(text, file, cursor) === cursor.anchor &&
    /\b(?:zelle|wert|diagrammwert|datenpunkt|cell|value|data point)\b/iu.test(
      text,
    );
  const wants =
    wantsEdit(text, grid || point ? "xlsx" : ext) ||
    (point &&
      wantsEdit(
        text.replace(/\b(?:powerpoint|pptx?|folie\w*|slide\w*)\b/giu, ""),
        "xlsx",
      ));
  if (!wants) return;
  const anchor = referencedAnchor(text, file, cursor);
  if (!anchor && selected.test(text)) return;
  return { id: file.id, name: file.name, rev: file.rev, ext, anchor };
}

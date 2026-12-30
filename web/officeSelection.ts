import { cellAnchor, mentionsCell } from "./cellReference";
import { withoutSourceName } from "./taskIntent";
import type { Ref } from "./api";
import { conditionalRequest, wantsEdit } from "./fileFollowUp";

export type OfficeSelection = {
  anchor: string;
  editable: boolean;
  picked?: boolean;
};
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
  /\b(?:markiert\w*|ausgewählt\w*|ausgewaehlt\w*|auswahl|markierung|aktuelle[nrs]? (?:zelle|absatz|bereich|zeile|satz|textstelle|textfeld)|diese[nrs]? (?:zelle|absatz|bereich|satz|textstelle|textfeld)|selected|selection|current (?:cell|paragraph|range|sentence|text box)|this (?:cell|paragraph|range|sentence|text box))\b/iu;

export function taskLocation(file: Ref, anchor?: string) {
  if (!file.rev || file.source || file.proposal || !anchor) return;
  const ext = file.name.split(".").at(-1)?.toLowerCase();
  const key = textRange(anchor)?.key ?? anchor;
  const ok =
    (["xlsx", "csv", "tsv"].includes(ext ?? "") &&
      /!([A-Z]{1,3}[1-9]\d{0,4})(?::[A-Z]{1,3}[1-9]\d{0,4})?$/.test(anchor)) ||
    (ext === "docx" && /^(?:P\d+|T\d+\.R\d+C\d+\.P\d+)$/.test(key)) ||
    (ext === "pptx" &&
      /^S\d+\.(?:\d+(?:\.(?:r\d+c\d+|v\d+))?|notes)$/.test(key)) ||
    (["txt", "md"].includes(ext ?? "") && /^L\d+$/.test(key));
  if (ok) return { id: file.id, name: file.name, rev: file.rev, anchor };
}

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
  const explicit = cellAnchor(text, file.name, cursor.anchor);
  if (!explicit && !mentionsCell(text) && !/\b[a-z]{1,3}\d+\b/iu.test(text)) {
    if (/\.xlsx$/i.test(file.name) && conditionalRequest(text))
      return cursor.anchor || undefined;
    // “Increase only the storage price” narrows an explicitly picked cell.
    // An initial cursor at A1 or a request for all prices cannot do this.
    // Some recognizers return the whole turn without punctuation. In
    // "… lass alle Formeln stehen" the quantifier protects formulas, it
    // does not expand the price request to the entire workbook. Vosk also
    // joins or repeats this particular quantifier ("lassalle alle").
    const request = text
      .trim()
      .replace(
        /[\s,;.!?](?:und\s+)?(?:lass(?:e|en)?|las|laß)(?:\s*alle)?\s+(?:bitte\s+)?(?:alle\s+)?formeln\s+(?:so\s+)?stehen[.!?]*$/iu,
        "",
      )
      .replace(
        /[\s,;.!?](?:and\s+)?(?:keep|leave)\s+(?:all\s+)?formulas(?:\s+(?:unchanged|intact|as\s+they\s+are))?[.!?]*$/iu,
        "",
      );
    if (
      cursor.picked &&
      /\.(xlsx|csv|tsv)$/i.test(file.name) &&
      /![A-Z]{1,3}[1-9]\d{0,4}$/.test(cursor.anchor) &&
      /\b(?:erh(?:ö|oe)h\w*|senk\w*|reduzier\w*|verdoppel\w*|halbiere?|increase|decrease|reduce|double|halve)\s+(?:bitte\s+)?(?:nur|ausschließlich|only)\b/iu.test(
        request,
      ) &&
      !/\b(?:all\w*|jede\w*|sämtlich\w*|mehrere|und|oder|zeile\w*|spalte\w*|blatt|arbeitsblatt|tabelle\w*|every|each|and|or|row\w*|column\w*|sheet|tab)\b/iu.test(
        request,
      )
    )
      return cursor.anchor;
  }
  return explicit;
}

export function requestedTaskLocation(
  text: string,
  file: Ref,
  current: string,
) {
  const phrase = withoutSourceName(text.normalize("NFKC").replace(/\s+/g, " "));
  if (!mentionsCell(phrase)) return taskLocation(file, current);
  const target = cellAnchor(phrase, file.name, current);
  if (!target || (selected.test(phrase) && target !== current)) return;
  return taskLocation(file, target);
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
  const point =
    ext === "pptx" &&
    /^S\d+\.\d+\.(?:v\d+|r\d+c\d+)$/.test(cursor.anchor) &&
    referencedAnchor(text, file, cursor) === cursor.anchor &&
    /\b(?:zelle|wert|diagrammwert|datenpunkt|cell|value|data point)\b/iu.test(
      text,
    );
  const wants =
    wantsEdit(text, point ? "xlsx" : ext) ||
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

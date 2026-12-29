import { t, type Obj } from "./api";

const invalid = () =>
  new Error(
    t(
      "Bitte einen rechteckigen Zellbereich mit Tabulatoren einfügen.",
      "Paste a rectangular block of tab-separated cells.",
    ),
  );
function limit() {
  return new Error(
    t(
      "Pro Entwurf sind bis zu 250 Zelländerungen möglich. Bitte kleinere Bereiche verwenden oder zuerst speichern.",
      "A draft can contain up to 250 cell changes. Paste fewer cells or save the draft first.",
    ),
  );
}

// Read Excel/Calc TSV as plain text only. Never read arbitrary clipboard HTML,
// remote URLs or external workbook metadata.
export function readBlock(text: string) {
  if (
    !text ||
    text.length > 100000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)
  )
    throw invalid();
  const input = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false,
    count = 0;
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === undefined) throw invalid();
      if (ch !== '"') value += ch;
      else if (input[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (ch === "\t" || ch === "\n" || ch === undefined) {
      if (++count > 250) throw limit();
      if (value.length > 32767) throw invalid();
      row.push(value);
      value = "";
      closed = false;
      if (ch !== "\t") {
        if (rows.length && row.length !== rows[0].length) throw invalid();
        rows.push(row);
        row = [];
      }
    } else if (closed) throw invalid();
    else if (ch === '"' && !value) quoted = true;
    else value += ch;
  }
  return rows;
}

function formulaLike(v: string) {
  const start = v.replace(
    /^[\s\ufeff\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f]+/u,
    "",
  );
  return (
    /^[=+@＝＋－＠-]/u.test(start) && !/^[+-]?\d+(?:[.,]\d+)?%?$/u.test(start)
  );
}

export function asTextBlock(data: string[][]) {
  const text = data
    .map((row) =>
      row
        .map((v) => {
          const text = (formulaLike(v) ? "'" : "") + v;
          return /[\t\n\r"]/u.test(text)
            ? '"' + text.replaceAll('"', '""') + '"'
            : text;
        })
        .join("\t"),
    )
    .join("\r\n");
  if (text.length > 1000000)
    throw new Error(
      t("Bitte einen kleineren Bereich kopieren.", "Copy a smaller range."),
    );
  return text;
}

type Options = {
  sheet: Obj;
  coords: number[];
  csv: boolean;
  column: (n: number) => string;
  parse: (key: string) => number[];
};
export function planBlock(
  text: string,
  { sheet, coords, csv, column, parse }: Options,
) {
  const data = readBlock(text);
  const [x, y, endX, endY] = coords;
  const bottom = y + data.length - 1,
    right = x + data[0].length - 1;
  if (
    bottom > 50000 ||
    right > 512 ||
    x < 1 ||
    y < 1 ||
    ((x !== endX || y !== endY) && (endX !== right || endY !== bottom))
  )
    throw new Error(
      t(
        "Die Daten passen nicht in die Auswahl. Wähle die obere linke Zelle oder einen gleich großen Bereich.",
        "Select the top-left cell or a range of the same size.",
      ),
    );
  for (const region of sheet.merged || []) {
    const [start, end] = region.split(":");
    const [a, b] = parse(start),
      [c, d] = parse(end || start);
    if (x <= c && y <= d && right >= a && bottom >= b)
      throw new Error(
        t(
          "Der Bereich enthält verbundene Zellen.",
          "The range includes merged cells.",
        ),
      );
  }
  const ops: Obj[] = [];
  for (const [dy, row] of data.entries()) {
    for (const [dx, item] of row.entries()) {
      const key = column(x + dx) + (y + dy);
      const cell = sheet.cells[key];
      if (cell?.type === "f")
        throw new Error(
          t(
            key + " enthält eine Formel. Füge nur die Eingabespalten ein.",
            key + " contains a formula. Paste into input columns only.",
          ),
        );
      if (item === String(cell?.raw ?? "")) continue;
      // Quotes keep formula-looking data inert in XLSX. The text editor for
      // CSV always stores raw fields and escapes formulas at export.
      const value =
        !csv && (formulaLike(item) || item.startsWith("'")) ? "'" + item : item;
      if (value.length > 32767) throw invalid();
      ops.push({ target: sheet.name + "!" + key, value });
    }
  }
  return { ops, end: column(right) + bottom };
}

// Keep groups alive only in the open editor. Individual ordinary cell
// operations still go through normal validation, autosave and merge paths.
const group = new WeakMap<Obj, symbol>();
export function pasteBatch(ops: Obj[], used: number) {
  if (ops.length + used > 250) throw limit();
  const key = Symbol();
  for (const op of ops) group.set(op, key);
}
export function splitUndo(ops: Obj[]) {
  let i = ops.length - 1;
  const last = group.get(ops[i]);
  if (last) while (i > 0 && group.get(ops[i - 1]) === last) i--;
  return [ops.slice(0, i), ops.slice(i)];
}

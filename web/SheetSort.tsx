import { useState } from "react";
import { ArrowDownAZ } from "lucide-react";
import { type Obj, t } from "./api";
import { CheckBox, Field, Icon, Modal } from "./ui";

export function SheetSort({
  sheet,
  column,
  point,
  range,
  table,
  apply,
  filtered,
}: {
  sheet: Obj;
  column: (num: number) => string;
  point: number;
  range: number[];
  table?: number[];
  apply: (op: Obj) => void;
  filtered: boolean;
}) {
  const [open, show] = useState(false);
  const [key, choose] = useState(point);
  const [direction, setDirection] = useState("asc");
  const [header, keep] = useState(false);
  const [x, y, a, b] = range;
  const inside =
    table && x >= table[0] && y >= table[1] && a <= table[2] && b <= table[3];
  const [left, top, right, bottom] = inside
    ? table
    : x === a && y === b
      ? [1, 1, sheet.cols, sheet.rows]
      : range;
  const first = top + Number(header);
  const size = bottom - first + 1;
  const overflow = size * (right - left + 1) > 20000;
  const valid =
    size >= 2 && key >= left && key <= right && !overflow && !filtered;
  const target =
    sheet.name + "!" + column(left) + first + ":" + column(right) + bottom;
  return (
    <>
      <Icon
        label={t("Sortieren", "Sort")}
        onClick={() => {
          choose(Math.min(Math.max(left, point), right));
          setDirection("asc");
          keep(
            !!inside ||
              (top === 1 &&
                bottom > top &&
                sheet.cells[column(left) + top]?.type === "s"),
          );
          show(true);
        }}
      >
        <ArrowDownAZ />
      </Icon>
      {open && (
        <Modal
          title={t("Zeilen sortieren", "Sort rows")}
          close={() => show(false)}
        >
          <div className="stack">
            <Field label={t("Sortieren nach", "Sort by")}>
              <select
                value={key}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {Array.from(
                  { length: Math.max(0, Math.min(512, right) - left + 1) },
                  (_, i) => {
                    const n = i + left;
                    const title = header && sheet.cells[column(n) + top]?.value;
                    return (
                      <option key={n} value={n}>
                        {column(n)}
                        {title ? " · " + String(title).slice(0, 75) : ""}
                      </option>
                    );
                  },
                )}
              </select>
            </Field>
            <Field label={t("Reihenfolge", "Order")}>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value)}
              >
                <option value="asc">{t("Aufsteigend", "Ascending")}</option>
                <option value="desc">{t("Absteigend", "Descending")}</option>
              </select>
            </Field>
            <CheckBox
              label={t("Kopfzeile beibehalten", "Preserve header row")}
              disabled={!!inside}
              value={header}
              onChange={keep}
            />
            {valid ? (
              <p>
                {target} · {size} {t("Zeilen", "rows")}
              </p>
            ) : (
              <p role="status">
                {filtered
                  ? t(
                      "Schließe Filter und Suche, damit alle zu sortierenden Zeilen sichtbar sind.",
                      "Close filters and search so you can see all rows before sorting.",
                    )
                  : overflow
                    ? t(
                        "Wähle höchstens 20.000 Zellen.",
                        "Select at most 20,000 cells.",
                      )
                    : t(
                        "Markiere mindestens zwei Datenzeilen.",
                        "Select at least two data rows.",
                      )}
              </p>
            )}
            <button
              type="button"
              className="primary"
              disabled={!valid}
              onClick={() => {
                apply({ op: "sort", target, sortBy: key, value: direction });
                show(false);
              }}
            >
              {t("Sortierung prüfen", "Preview sort")}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

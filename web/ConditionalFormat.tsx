import { useState } from "react";
import { t, region, type Obj } from "./api";
import { Modal, Field } from "./ui";
import {
  ruleNumber,
  ruleText,
  ruleColors,
  formattedThreshold,
  ruleConflict,
  ruleSample,
} from "./sheetRules";
import { coord } from "./gridValues";
import "./conditionalFormat.css";

function within(key: string, range: string) {
  const [start, end] = range.split(":");
  const [x, y] = coord(key),
    [l, t] = coord(start),
    [r, b] = coord(end ?? start);
  return x >= l && x <= r && y >= t && y <= b;
}

export function ConditionalFormat({
  sheet,
  area,
  close,
  apply,
}: {
  sheet: Obj;
  area: string;
  close: () => void;
  apply: (op: Obj) => void;
}) {
  const rules: Obj[] = sheet.conditions || [];
  const [i, choose] = useState(() =>
    rules.findIndex(
      (r) => r.range === area || (!area.includes(":") && within(area, r.range)),
    ),
  );
  const rule = rules[i];
  return (
    <Modal
      title={t("Bedingte Formatierung", "Conditional formatting")}
      close={close}
    >
      <div className="conditionEditor stack">
        {rules.length > 0 && (
          <Field label={t("Regel", "Rule")}>
            <select value={i} onChange={(e) => choose(Number(e.target.value))}>
              <option value="-1">
                {t("Neue Regel", "New rule")} · {area}
              </option>
              {rules.map((r, j) => (
                <option key={j} value={j}>
                  {r.range} · {ruleText(r)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Editor
          key={i}
          name={sheet.name}
          cells={sheet.cells}
          conflict={ruleConflict(rule?.range ?? area, rules, rule)}
          rule={rule}
          range={rule?.range ?? area}
          close={close}
          apply={apply}
        />
      </div>
    </Modal>
  );
}

function Editor({
  name,
  cells,
  conflict,
  rule,
  range,
  close,
  apply,
}: {
  name: string;
  cells: Record<string, Obj>;
  conflict?: string;
  rule?: Obj;
  range: string;
  close: () => void;
  apply: (op: Obj) => void;
}) {
  const [comparison, operator] = useState<string>(rule?.comparison ?? ">");
  const [value, setValue] = useState(
    rule ? formattedThreshold(rule.threshold) : "",
  );
  const [tone, setTone] = useState<string>(rule?.tone ?? "orange");
  const threshold = ruleNumber(value, region);
  const sample =
    threshold !== undefined && !conflict
      ? ruleSample(cells, range, comparison, threshold)
      : undefined;
  const target = name + "!" + range;
  const options = [
    [">", t("größer als", "greater than")],
    ["<", t("kleiner als", "less than")],
    [">=", t("größer oder gleich", "greater than or equal to")],
    ["<=", t("kleiner oder gleich", "less than or equal to")],
    ["=", t("gleich", "equal to")],
    ["<>", t("ungleich", "not equal to")],
  ];
  const prior = rule && {
    priority: rule.priority,
    range,
    legacy: rule.legacy,
    threshold: rule.threshold,
    comparison: rule.comparison,
    tone: rule.tone,
  };
  function change(remove = false) {
    if (!remove && (!sample || conflict)) return;
    apply(
      remove
        ? { op: "removeConditional", target, rule: prior, value: "" }
        : {
            op: "conditional",
            target,
            value: threshold,
            comparison,
            tone,
            ...(prior ? { rule: prior } : {}),
          },
    );
    close();
  }
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        change();
      }}
    >
      <div>
        <strong>{target}</strong>
        {rule && (
          <p>
            {t("Bisherige Regel", "Existing rule")} · {rule.matches}{" "}
            {t("Treffer", "matches")}
            {rule.unknown > 0 &&
              " · " + rule.unknown + t(" ungeprüft", " unchecked")}
          </p>
        )}
      </div>
      <Field label={t("Zellwert", "Cell value")}>
        <select value={comparison} onChange={(e) => operator(e.target.value)}>
          {options.map(([op, label]) => (
            <option key={op} value={op}>
              {label} ({op})
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("Schwellenwert", "Threshold")}>
        <input
          type="text"
          inputMode="decimal"
          maxLength={36}
          required
          value={value}
          placeholder={t("z. B. 1.234,56 oder 12 %", "e.g. 1,234.56 or 12%")}
          aria-invalid={!!value && threshold === undefined}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      {value && threshold === undefined && (
        <small role="alert">
          {t(
            "Gib eine Zahl mit höchstens 15 gültigen Stellen ein.",
            "Enter a number with up to 15 significant digits.",
          )}
        </small>
      )}
      <fieldset className="conditionColors">
        <legend>{t("Hervorhebung", "Highlight")}</legend>
        {Object.entries(ruleColors).map(([key, [de, en, fill, ink]]) => (
          <label key={key} style={{ color: ink, backgroundColor: fill }}>
            <input
              type="radio"
              name="tone"
              checked={key === tone}
              onChange={() => setTone(key)}
            />
            {t(de, en)}
          </label>
        ))}
      </fieldset>
      {conflict && <small role="alert">{conflict}</small>}
      {sample && (
        <div className="conditionSample" role="status" aria-live="polite">
          <strong>{ruleText({ tone, threshold, comparison })}</strong>
          {" · " + sample.matches + t(" Treffer", " matches")}
          {sample.sample.length > 0 && " · " + sample.sample.join(", ")}
          {sample.matches > sample.sample.length && " …"}
          {sample.unknown > 0 &&
            " · " + sample.unknown + t(" ungeprüft", " unchecked")}
        </div>
      )}
      <small>
        {t(
          "Gilt für Zahlen und berechnete Werte, auch in ausgeblendeten Zeilen. Leere Zellen und Text bleiben unverändert.",
          "Applies to numbers and formula results, including hidden rows. Blanks and text are ignored.",
        )}
      </small>
      <div className="formbuttons">
        {rule && (
          <button className="danger" type="button" onClick={() => change(true)}>
            {t("Regel entfernen", "Remove rule")}
          </button>
        )}
        <button type="button" onClick={close}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="primary" type="submit" disabled={!sample}>
          {t("Vorschau erstellen", "Preview rule")}
        </button>
      </div>
    </form>
  );
}

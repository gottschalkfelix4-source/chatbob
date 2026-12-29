import { useMemo, useState } from "react";
import { region, t } from "./api";
import { evaluate, readCalculation, type Calculation } from "./codeCalculation";

export function demo() {
  const spec: Calculation = {
    chatbob: "calculator.v1",
    title: t("Kosten für ein Team", "Team cost"),
    fields: [
      {
        id: "seats",
        label: t("Arbeitsplätze", "Seats"),
        min: 1,
        max: 100,
        step: 1,
        value: 8,
      },
      {
        id: "rate",
        label: t("Monatspreis pro Platz (€)", "Monthly price per seat (€)"),
        min: 0,
        max: 200,
        step: 0.5,
        value: 12.5,
      },
      {
        id: "months",
        label: t("Laufzeit in Monaten", "Duration in months"),
        min: 1,
        max: 36,
        step: 1,
        value: 12,
      },
    ],
    results: [
      {
        id: "monthly",
        label: t("Pro Monat", "Per month"),
        left: "seats",
        op: "*",
        right: "rate",
        unit: "€",
      },
      {
        id: "total",
        label: t("Gesamtkosten", "Total cost"),
        left: "monthly",
        op: "*",
        right: "months",
        unit: "€",
      },
    ],
  };
  return JSON.stringify(spec, null, 2);
}

function Form({ spec }: { spec: Calculation }) {
  const start = () => spec.fields.map((f) => String(f.value));
  const [values, set] = useState(start);
  const numbers = evaluate(spec, values);
  const names = new Map(
    [...spec.fields, ...spec.results].map((v) => [v.id, v.label]),
  );
  function update(i: number, s: string) {
    set(values.map((v, k) => (k === i ? s : v)));
  }
  return (
    <section
      className="stack"
      style={{ minWidth: 0, overflowWrap: "anywhere" }}
      aria-label={t("Interaktiver Rechner", "Interactive calculator")}
    >
      <div className="spread wrap">
        <h3>{spec.title}</h3>
        <button onClick={() => set(start())}>
          {t("Zurücksetzen", "Reset")}
        </button>
      </div>
      {spec.fields.map((f, i) => (
        <div className="stack tight" key={f.id}>
          <label className="spread wrap">
            {f.label}
            <input
              style={{ width: 110, maxWidth: "100%" }}
              type="number"
              min={f.min}
              max={f.max}
              step={f.step}
              value={values[i]}
              onChange={(e) => update(i, e.target.value)}
            />
          </label>
          <input
            type="range"
            min={f.min}
            max={f.max}
            step={f.step}
            value={values[i] || f.min}
            aria-label={f.label}
            onChange={(e) => update(i, e.target.value)}
          />
          <small>
            {f.min} – {f.max} · {t("Schrittweite", "Step")} {f.step}
          </small>
        </div>
      ))}
      <div role="status" aria-atomic="true" className="stack tight">
        {spec.results.map((r, i) => (
          <div key={r.id}>
            <div className="spread wrap">
              <span>{r.label}</span>
              <strong>
                {numbers[i] === null
                  ? "–"
                  : numbers[i].toLocaleString(region, {
                      maximumSignificantDigits: 12,
                    }) +
                    " " +
                    (r.unit || "")}
              </strong>
            </div>
            <small>
              {names.get(r.left)} {r.op} {names.get(r.right)}
            </small>
          </div>
        ))}
        {numbers.includes(null) && (
          <small>
            {t(
              "Wertebereich, Schrittweite und Division durch null prüfen.",
              "Check ranges, step size and division by zero.",
            )}
          </small>
        )}
      </div>
      <small>
        {t(
          "Lokale Vorschau. Die Regler verändern die Datei nicht.",
          "Local preview. Sliders leave the file unchanged.",
        )}
      </small>
    </section>
  );
}

export function Calculator({ source }: { source: string }) {
  const spec = useMemo(() => readCalculation(source), [source]);
  if (!spec)
    return (
      <p role="status">
        {t(
          "Für die interaktive Vorschau braucht es einen gültigen Rechner im Format calculator.v1. Ein Beispiel findest du im leeren Code-Arbeitsbereich.",
          "The interactive preview needs a valid calculator.v1 definition. A blank Code workspace offers an example.",
        )}
      </p>
    );
  return <Form key={source} spec={spec} />;
}

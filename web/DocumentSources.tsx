import { useMemo, useState } from "react";
import { ArrowUpRight, Calculator } from "lucide-react";
import { type Obj, type Ref, t, region as locale } from "./api";
import { useHub } from "./state";
import { KindIcon } from "./ui";
import { pageNumber, sourceLocations } from "./sourceLocations";
import AnswerPassages from "./AnswerPassages";
import "./document-sources.css";

export default function DocumentSources({
  file,
  text,
  message,
}: {
  file: Obj;
  text: string;
  message?: string;
}) {
  const h = useHub();
  const { first, other } = useMemo(
    () => sourceLocations(file, text),
    [file, text],
  );
  const [expanded, setExpanded] = useState(false);
  const [query, search] = useState("");
  const ocr = new Set<string>(file.ocrSources ?? []);
  const ref = {
    id: file.id,
    name: file.name,
    rev: file.rev,
    source: true,
  } as Ref;
  const calc = file.calculation as Obj | undefined;
  const delta = file.difference as Obj | undefined;
  function value(input: string, money: boolean, sign = false) {
    const n = new Intl.NumberFormat(locale, {
      minimumFractionDigits: money && delta?.unit ? 2 : 0,
      maximumFractionDigits: 16,
      signDisplay: sign ? "exceptZero" : "auto",
    });
    const formatted = (n.format as (v: string | number) => string)(input);
    return formatted + (money && delta?.unit ? " " + delta.unit : "");
  }
  function amount(calc: Obj) {
    const title: Record<string, string> = {
      sum: t("Summe", "Sum"),
      avg: t("Durchschnitt", "Average"),
      min: "Minimum",
      max: "Maximum",
      median: "Median",
    };
    const number = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 20,
      minimumFractionDigits: calc.unit && calc.unit !== "%" ? 2 : 0,
      style: calc.unit === "%" ? "percent" : "decimal",
    });
    // Keep the exact decimal string from the calculation for large amounts.
    const value = (number.format as (v: string | number) => string)(calc.value);
    return (
      title[calc.stat] +
      " " +
      (calc.rounded ? "≈ " : "") +
      value +
      (calc.unit && calc.unit !== "%" ? " " + calc.unit : "")
    );
  }
  function location(anchor?: string) {
    if (!anchor) return "";
    const page = pageNumber(anchor);
    return (
      (page ? t("Seite ", "Page ") + page : anchor) +
      (ocr.has(anchor) && !anchor.endsWith(" · OCR") ? " · OCR" : "")
    );
  }
  function button(anchor?: string, compact = false) {
    const name = file.name + " · v" + file.rev;
    const label = name + (anchor ? " · " + location(anchor) : "");
    return (
      <button
        key={anchor || name}
        type="button"
        aria-label={label}
        title={label}
        onClick={() => h.show({ ...ref, anchor })}
      >
        {!compact && <KindIcon ext={file.name.split(".").at(-1)} />}
        <span>{compact ? location(anchor) : label}</span>
        {!compact && <ArrowUpRight />}
      </button>
    );
  }
  return (
    <div className="documentSources">
      {delta && (
        <button
          type="button"
          className="sourceCalculation sourceDifference"
          onClick={() => h.show({ ...ref, anchor: delta.total })}
        >
          <Calculator aria-hidden="true" />
          <span>
            <small>{t("Lokal nachgerechnet", "Verified locally")}</small>
            <strong>{value(delta.difference, true, true)}</strong>
            {delta.lines ? (
              <span>
                {delta.lines.length === 1
                  ? t("1 geänderte Position", "1 changed item")
                  : delta.lines.length +
                    t(" geänderte Positionen", " changed items")}
              </span>
            ) : (
              <span>
                {value(delta.constant, delta.unitOnFactor)} × (
                {value(delta.new, !delta.unitOnFactor)} −{" "}
                {value(delta.old, !delta.unitOnFactor)})
              </span>
            )}
            {delta.equation && delta.unit && (
              <span className="differenceInputs">
                {delta.unitOnFactor
                  ? t("Menge", "Quantity")
                  : t("Einzelpreis", "Unit price")}{" "}
                {value(delta.old, !delta.unitOnFactor)} →{" "}
                {value(delta.new, !delta.unitOnFactor)}
                {" · "}
                {delta.unitOnFactor
                  ? t("Einzelpreis", "Unit price")
                  : t("Menge", "Quantity")}{" "}
                {value(delta.constant, delta.unitOnFactor)}
                {t(" (unverändert)", " (unchanged)")}
              </span>
            )}
            <small>
              {t("Summe", "Total")} {value(delta.before, true)} →{" "}
              {value(delta.after, true)}
            </small>
            <small>
              {file.name} · v{file.comparedTo} → v{file.rev} · {delta.total}
            </small>
          </span>
          <ArrowUpRight aria-hidden="true" />
        </button>
      )}
      {delta?.lines && (
        <details className="sourceProducts">
          <summary>{t("Rechnung je Position", "Calculation by item")}</summary>
          {delta.lines.map((line: Obj) => (
            <section key={line.product}>
              <div>
                {button(line.product, true)}
                <strong>{value(line.difference, true, true)}</strong>
              </div>
              <span>
                v{file.comparedTo} ·{" "}
                {line.inputs
                  .map((part: Obj) => value(part.old, part.money))
                  .join(" × ")}{" "}
                = {value(line.before, true)}
              </span>
              <span>
                v{file.rev} ·{" "}
                {line.inputs
                  .map((part: Obj) => value(part.new, part.money))
                  .join(" × ")}{" "}
                = {value(line.after, true)}
              </span>
              <div>
                {line.inputs.map((part: Obj) => button(part.target, true))}
              </div>
            </section>
          ))}
        </details>
      )}
      {calc && (
        <button
          type="button"
          className="sourceCalculation"
          onClick={() => h.show({ ...ref, anchor: calc.range })}
        >
          <Calculator />
          <span>
            <strong>{amount(calc)}</strong>
            <small>
              {t("Lokal berechnet", "Calculated locally")} ·{" "}
              {calc.count.toLocaleString(locale)}{" "}
              {calc.count === 1 ? t("Wert", "value") : t("Werte", "values")}
              {calc.empty
                ? " · " +
                  calc.empty.toLocaleString(locale) +
                  " " +
                  t("leer", "empty")
                : ""}{" "}
            </small>
            <small>
              {file.name} · v{file.rev} · {calc.range}
            </small>
          </span>
          <ArrowUpRight />
        </button>
      )}
      {!calc && (first.length ? first.map((a) => button(a)) : button())}
      {!calc && message && file.passages && (
        <AnswerPassages message={message} file={file} />
      )}
      {!calc && !!other.length && (
        <details onToggle={(e) => setExpanded(e.currentTarget.open)}>
          <summary>
            {t("Weitere Fundstellen", "More locations")} ({other.length})
          </summary>
          {expanded && (
            <div className="documentLocations">
              {other.length > 12 && (
                <input
                  type="search"
                  placeholder={t("Fundstellen filtern", "Filter locations")}
                  aria-label={t("Fundstellen filtern", "Filter locations")}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              )}
              {other
                .filter((a) =>
                  location(a)
                    .toLowerCase()
                    .includes(query.trim().toLowerCase()),
                )
                .map((a) => button(a, true))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}

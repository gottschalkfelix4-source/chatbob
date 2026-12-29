import { AlertCircle } from "lucide-react";
import { ApiError, date, region, t, type Obj } from "./api";
import { Issue } from "./ui";
import { displayError } from "./errorMessages";

function label(key: string) {
  const names: Record<string, string> = {
    concurrent: t("Gleichzeitige Aufträge", "Concurrent jobs"),
    messages: t("Nachrichten", "Messages"),
    input: t("Eingabetokens", "Input tokens"),
    output: t("Ausgabetokens", "Output tokens"),
    cost: t("Kosten", "Cost"),
    minutes: t("Sprachminuten", "Voice minutes"),
    images: t("Bilder", "Images"),
    toolSeconds: t("Werkzeuglaufzeit", "Tool time"),
    unknownCost: t("Preis unbekannt", "Unknown price"),
    mixedCurrency: t(
      "Unterschiedliche Währungen im gemeinsamen Kostenlimit",
      "Shared spending limit uses different currencies",
    ),
    unknownCurrency: t("Währung unbekannt", "Currency unknown"),
  };
  return Object.hasOwn(names, key) ? names[key] : undefined;
}
const scope = (name: string) =>
  name === "Konto" ? t("Konto", "Account") : name;

function windowLabel(until?: number) {
  if (
    !until ||
    !Number.isSafeInteger(until) ||
    until <= Date.now() ||
    until > 8.64e15
  )
    return "";
  return t("Neues Zeitfenster ab ", "New window starts ") + date(until);
}

export function BudgetWarnings({
  targets,
  finished = false,
}: {
  targets: Obj[];
  finished?: boolean;
}) {
  const lines = Array.from(
    new Set(
      targets.flatMap((target) =>
        (target.warnings ?? []).flatMap((warning: Obj) => {
          const metric = label(warning.key);
          if (!metric || !warning.limit) return [];
          const concurrent = warning.key === "concurrent";
          const timing = concurrent ? "" : windowLabel(warning.until);
          if (concurrent ? finished : !timing) return [];
          return [
            [scope(warning.limit), metric, timing].filter(Boolean).join(" · "),
          ];
        }),
      ),
    ),
  ) as string[];
  if (!lines.length) return null;
  return (
    <div className="budgetWarnings caption break" role="status">
      <strong>
        {t(
          "Reservierung ab Warnschwelle",
          "Reservation reached the warning level",
        )}
      </strong>{" "}
      {lines[0]}
      {lines.length > 1 && (
        <details>
          <summary>
            {t("Weitere Hinweise", "More notices")} · {lines.length - 1}
          </summary>
          {lines.slice(1).map((text) => (
            <div key={text}>{text}</div>
          ))}
        </details>
      )}
    </div>
  );
}

export function BudgetIssue({
  error,
  focus,
  models,
  parameters,
}: {
  error: string | ApiError;
  focus: () => void;
  models?: () => void;
  parameters?: () => void;
}) {
  if (!(error instanceof ApiError)) return <Issue error={error} />;
  const context =
    error.status === 413 && error.detail.startsWith("Kontext zu klein · ");
  const input =
    error.status === 413 && error.detail.startsWith("Eingabe zu lang · ");
  const output =
    error.status === 422 &&
    error.detail.startsWith("Ausgabegrenze des Modells überschritten · ");
  const parameter =
    error.status === 422 &&
    (error.detail.startsWith("Parameter im Modellprofil nicht freigegeben") ||
      error.detail.startsWith("Denkaufwand vom Anbieter nicht unterstützt · "));
  const profile =
    error.status === 422 &&
    (error.detail.startsWith("Ausgabefeld vom Anbieter nicht unterstützt · ") ||
      error.detail.startsWith("Textausgabe nicht unterstützt · "));
  const modelIssue = context || input || output || parameter || profile;
  const key = error.meter || "";
  const metric = label(key);
  if (!modelIssue && (error.status !== 429 || !metric))
    return <Issue error={error} />;
  const name = scope(
    error.detail.slice(0, Math.max(0, error.detail.lastIndexOf(" · "))),
  );
  const match = error.detail.match(
    /\(([0-9.e+-]+) \+ ([0-9.e+-]+) > ([0-9.e+-]+)\)$/,
  );
  const number = (v: string) =>
    Number(v).toLocaleString(region, { maximumSignificantDigits: 9 });
  const currency =
    error.limitCurrency && /^[A-Z]{3}$/.test(error.limitCurrency)
      ? error.limitCurrency
      : undefined;
  const amount =
    match && match.slice(1).every((v) => Number.isFinite(Number(v)))
      ? [
          t("Belegt", "Used or held") + " " + number(match[1]),
          t("Angefragt", "Requested") + " " + number(match[2]),
          t("Limit", "Limit") + " " + number(match[3]),
        ].join(" · ")
      : "";
  const tip =
    key === "concurrent"
      ? t(
          "Warte, bis ein Auftrag endet, oder wähle für den Vergleich weniger Modelle.",
          "Wait for a job to finish or select fewer models for comparison.",
        )
      : key === "mixedCurrency" || key === "unknownCurrency"
        ? t(
            "Wähle ein kostenloses Modell oder prüfe, ob die Modelle und die bisherigen Buchungen dieselbe Währung verwenden. Es findet keine Umrechnung statt.",
            "Choose a free model or check that the models and previous charges use the same currency. No exchange rate is applied.",
          )
        : key === "unknownCost"
          ? t(
              "Für ein festes Kostenlimit ist ein Modell mit geprüftem Preis erforderlich.",
              "A hard spending limit requires a model with a known price.",
            )
          : key === "messages"
            ? t(
                "Warte auf das nächste Zeitfenster oder verkleinere den Vergleich.",
                "Wait for the next window or compare fewer models.",
              )
            : key === "output"
              ? t(
                  "Verringere die Antwortlänge oder nutze die automatische Begrenzung.",
                  "Reduce the reply length or use the automatic limit.",
                )
              : key === "input"
                ? t(
                    "Kürze die Anfrage oder entferne nicht benötigte Anhänge.",
                    "Shorten the prompt or remove unnecessary attachments.",
                  )
                : key === "cost"
                  ? t(
                      "Verkleinere die Auswahl oder begrenze die Antwortlänge.",
                      "Reduce your selection or limit the reply length.",
                    )
                  : "";
  return (
    <div className="issue budgetIssue" role="alert">
      <AlertCircle />
      <div className="stack tight break">
        {modelIssue ? (
          <span>{displayError(error.detail, t("de", "en"))}</span>
        ) : (
          <>
            <strong>
              {[name, metric, currency].filter(Boolean).join(" · ")}
            </strong>
            {!!amount && <small>{amount}</small>}
            {tip && <span>{tip}</span>}
            {windowLabel(error.limitUntil) && (
              <small>{windowLabel(error.limitUntil)}</small>
            )}
          </>
        )}
        <div className="row wrap">
          <button type="button" className="link" onClick={focus}>
            {t("Entwurf bearbeiten", "Edit draft")}
          </button>
          {parameters &&
            (parameter ||
              output ||
              context ||
              key === "cost" ||
              key === "output") && (
              <button type="button" className="link" onClick={parameters}>
                {parameter
                  ? t("Parameter prüfen", "Review parameters")
                  : t("Antwortlänge anpassen", "Adjust reply length")}
              </button>
            )}
          {models && (
            <button type="button" className="link" onClick={models}>
              {t("Modellauswahl prüfen", "Review model selection")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

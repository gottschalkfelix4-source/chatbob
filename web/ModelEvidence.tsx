import { date, t, type Obj } from "./api";
import { Field } from "./ui";

// An automatic decision is evidence supplied by the server, never a value the
// operator can manufacture with the select. Keep the two channels separate.
function decision(info: Obj | undefined) {
  if (!info || info.source === "reported" || info.source === "retained")
    return "auto";
  return ["manual", "unsupported"].includes(info.state) ? info.state : "auto";
}

function source(info?: Obj) {
  if (!info) return t("Unbekannt", "Unknown");
  if (info.state === "tested") return t("Getestet", "Tested");
  if (info.state === "documented")
    return t("Dokumentiert · AI Router", "Documented · AI Router");
  if (info.source === "retained")
    return t("Früher ausgeschlossen", "Previously ruled out");
  if (info.state === "unsupported")
    return t("Nicht unterstützt", "Unsupported");
  return t("Gemeldet", "Reported");
}

export function ModelEvidence({
  labels,
  draft,
  evidence,
  change,
}: {
  labels: Record<string, string>;
  draft: Obj;
  evidence?: Obj;
  change: (patch: Obj) => void;
}) {
  const update = (key: string, value: string, reason: string) => {
    const caps = { ...draft.caps };
    const reset = new Set<string>(draft.resetCaps || []);
    if (value === "auto") {
      delete caps[key];
      reset.add(key);
    } else {
      caps[key] = { state: value, reason };
      reset.delete(key);
    }
    change({ caps, resetCaps: [...reset] });
  };
  return (
    <>
      <small>
        {t(
          "Automatisch verwendet die vorliegenden Nachweise. Eine eigene Entscheidung bleibt bis zur Rückkehr zu „Automatisch“ erhalten. Gründe ohne Zugangsdaten eintragen.",
          "Automatic follows the current evidence. A manual choice stays in place until you switch back to Automatic. Keep credentials out of reasons.",
        )}
      </small>
      <div className="providerCapabilities">
        {Object.entries(labels).map(([key, label]) => {
          const info = draft.caps?.[key];
          const value = decision(info);
          const auto = (evidence || draft).automaticCaps?.[key];
          const description = [
            source(auto),
            auto?.source === "reported" &&
            (evidence || draft).reported?.source === "offline"
              ? t("Import", "Imported")
              : "",
            auto?.at && date(auto.at),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <div key={key}>
              <Field label={label}>
                <select
                  aria-label={label}
                  value={value}
                  onChange={(e) =>
                    update(
                      key,
                      e.target.value,
                      value === "auto" ? "" : info.reason || "",
                    )
                  }
                >
                  <option value="auto">{t("Automatisch", "Automatic")}</option>
                  <option value="manual">
                    {t("Manuell aktiviert", "Manually enabled")}
                  </option>
                  <option value="unsupported">
                    {t("Nicht unterstützt", "Unsupported")}
                  </option>
                </select>
              </Field>
              <small>
                {value !== "auto" && t("Automatisch · ", "Automatic · ")}
                {description}
              </small>
              {value !== "auto" && (
                <Field label={label + " · " + t("Begründung", "Reason")}>
                  <input
                    value={info.reason || ""}
                    required
                    pattern={".*\\S.*"}
                    maxLength={160}
                    onInvalid={(e) => {
                      const details = e.currentTarget.closest("details");
                      if (details) details.open = true;
                    }}
                    onChange={(e) => update(key, value, e.target.value)}
                  />
                </Field>
              )}
              {value !== "auto" && info.at && (
                <small>
                  {t("Manuell", "Manual")} · {date(info.at)}
                </small>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

export function CatalogNotice({ status }: { status?: string }) {
  if (status === "missing")
    return (
      <small className="providerAdvisory">
        {t(
          "Die ID fehlt in der letzten Liste. Das Modell bleibt eingerichtet. Vor der Nutzung die Verfügbarkeit prüfen.",
          "This ID is missing from the latest list. The model stays configured. Check availability before use.",
        )}
      </small>
    );
  if (status === "partial")
    return (
      <small className="providerAdvisory">
        {t(
          "Die letzte Meldung ist unvollständig. Frühere Grenzen und Ausschlüsse gelten weiter.",
          "The latest report is incomplete. Previous limits and exclusions still apply.",
        )}
      </small>
    );
  return null;
}

export function OutputFieldInfo({ wire }: { wire?: Obj }) {
  if (!wire) return null;
  const labels: Record<string, string> = {
    manual: t("Manuell", "Manual"),
    protocol: t("Protokoll", "Protocol"),
    reported: t("Gemeldet", "Reported"),
    retained: t("Frühere Meldung", "Earlier report"),
  };
  return (
    <small className={wire.blocked ? "providerAdvisory" : "break"}>
      {t("Ausgabefeld", "Output field")} · <code>{wire.name}</code> ·{" "}
      {labels[wire.source]}
      {wire.blocked &&
        t(
          " · Der Anbieter unterstützt dieses Feld nicht. Vor der Nutzung das Modellprofil prüfen.",
          " · The provider does not support this field. Check the model profile before use.",
        )}
    </small>
  );
}

function original(v: Obj, field: string) {
  return (
    v.reported?.[field] ||
    v.retained?.[field]?.value ||
    v.documentedLimits?.[field]
  );
}

function automaticValue(v: Obj, field: string) {
  const input = original(v, "input");
  const output = original(v, "output") || 1024;
  if (field === "output") return output;
  if (field === "input") return input || null;
  return (
    original(v, "context") || (input ? Math.min(1e9, input + output) : 8192)
  );
}

export function BoundEditor({
  draft,
  evidence,
  chat,
  change,
}: {
  draft: Obj;
  evidence?: Obj;
  chat: boolean;
  change: (patch: Obj) => void;
}) {
  const manual: string[] = draft.manualLimits || [];
  const v = evidence || draft;
  const reset = (fields: string[]) => {
    change({
      ...Object.fromEntries(fields.map((key) => [key, automaticValue(v, key)])),
      manualLimits: manual.filter((key) => !fields.includes(key)),
    });
  };
  const labels = {
    context: t("Kontext (Tokens)", "Context (tokens)"),
    input: t("Max. Eingabe", "Max input"),
    output: t("Max. Ausgabe", "Max output"),
    runtime: t("Laufzeitkontext", "Runtime context"),
    runtimeInput: t("Laufzeit · Eingabe", "Runtime input"),
    runtimeOutput: t("Laufzeit · Ausgabe", "Runtime output"),
  };
  return (
    <details className="expand">
      <summary>{t("Grenzen anpassen", "Adjust limits")}</summary>
      <div className="providerBounds">
        {Object.entries(labels).map(([key, label]) => {
          const runtime = key.startsWith("runtime");
          const fixed = manual.includes(key);
          const separate =
            key === "context" &&
            !fixed &&
            !original(v, "context") &&
            !!original(v, "input");
          const value = separate
            ? ""
            : runtime || fixed
              ? draft[key]
              : automaticValue(v, key);
          return (
            <div key={key}>
              <Field label={label}>
                <input
                  required={!separate && ["context", "output"].includes(key)}
                  min={1}
                  max={1000000000}
                  type="number"
                  step="1"
                  value={value ?? ""}
                  placeholder={
                    separate
                      ? t("Getrennt", "Separate")
                      : runtime
                        ? t("Optional", "Optional")
                        : t("Automatisch", "Automatic")
                  }
                  onChange={(e) => {
                    const next = e.target.value ? Number(e.target.value) : null;
                    change({
                      [key]: next,
                      ...(!runtime && !fixed
                        ? { manualLimits: [...manual, key] }
                        : {}),
                    });
                  }}
                />
              </Field>
              {fixed && (
                <button
                  type="button"
                  className="link"
                  aria-label={
                    t("Auf automatisch", "Use automatic") +
                    " · " +
                    (key === "context"
                      ? t("Kontext", "Context")
                      : key === "input"
                        ? t("Eingabe", "Input")
                        : t("Ausgabe", "Output"))
                  }
                  onClick={() => reset([key])}
                >
                  {t("Auf automatisch", "Use automatic")}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <small>
        {t(
          "Unveränderte Felder folgen neuen Anbietermeldungen. Laufzeitgrenzen gelten zusätzlich und bleiben beim Zurücksetzen bestehen. Zum Entfernen das jeweilige Feld leeren.",
          "Unchanged fields follow new reports. Runtime caps apply independently and survive resets. Clear a runtime field to remove its cap.",
        )}
      </small>
      {manual.length > 0 && (
        <button type="button" onClick={() => reset(manual)}>
          {v.reported?.id
            ? t("Anbieterwerte übernehmen", "Use provider limits")
            : t("Manuelle Grenzen zurücksetzen", "Reset manual limits")}
        </button>
      )}
      {chat && (
        <Field
          label={t("Ausgabefeld", "Output field")}
          hint={t(
            "Automatisch verwendet die Meldung oder max_tokens. Pro Anfrage wird genau ein Feld übermittelt. Kein automatischer zweiter Versuch.",
            "Automatic uses the reported field or max_tokens. Each request sends a single field. No automatic retries.",
          )}
        >
          <select
            value={draft.outputField || "auto"}
            aria-label={t("Ausgabefeld", "Output field")}
            onChange={(e) => change({ outputField: e.target.value })}
          >
            <option value="auto">{t("Automatisch", "Automatic")}</option>
            {["max_tokens", "max_completion_tokens"].map((key) => (
              <option
                key={key}
                value={key}
                disabled={
                  v.wireOutput?.supported &&
                  !v.wireOutput.supported.includes(key)
                }
              >
                {key}
              </option>
            ))}
          </select>
        </Field>
      )}
    </details>
  );
}

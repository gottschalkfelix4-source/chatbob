import { useEffect, useState } from "react";
import {
  call,
  date,
  del,
  invalidate,
  region,
  t,
  useData,
  type Obj,
} from "./api";
import { Action, Busy, Issue, Modal } from "./ui";
import { costUnit, QuotaCosts, splitCurrency } from "./QuotaCost";
import { CatalogNotice, OutputFieldInfo } from "./ModelEvidence";
import "./ProviderControls.css";

// A draft is evaluated on our server. The URL, model ID and revision are part
// of the request identity, so an earlier response cannot describe another draft.
function usePreview(path: string, input: Obj | null) {
  const request = input ? JSON.stringify(input) : "";
  const key = path + " " + request;
  const [last, save] = useState<{ key: string; value?: Obj; error?: Error }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      call<Obj>(path, "POST", JSON.parse(request), controller.signal)
        .then((value) => {
          if (!controller.signal.aborted) save({ key, value });
        })
        .catch((error) => {
          if (!controller.signal.aborted) save({ key, error });
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, path, request]);
  return last?.key === key ? last : undefined;
}

export function useProfilePreview(draft: Obj, revision?: number) {
  const {
    exact,
    connection,
    connectionRev,
    context,
    input,
    output,
    manualLimits,
    runtime,
    runtimeInput,
    runtimeOutput,
    outputField,
  } = draft;
  return usePreview(
    "models/preview",
    exact.trim()
      ? {
          name: "Preview",
          exact,
          connection,
          connectionRev,
          context,
          input,
          output,
          manualLimits,
          runtime,
          runtimeInput,
          runtimeOutput,
          outputField,
          expectedRev: revision,
        }
      : null,
  );
}

export function ProfileLimits({
  draft,
  preview,
}: {
  draft: Obj;
  preview: ReturnType<typeof useProfilePreview>;
}) {
  if (!draft.exact.trim()) return null;
  if (preview?.error) return <Issue error={preview.error} />;
  const v = preview?.value;
  if (!v)
    return (
      <small role="status">
        {t("Berechne Grenzen …", "Calculating limits …")}
      </small>
    );
  const shown = (n?: number) => (n ? n.toLocaleString(region) : "—");
  const labels: Record<string, string> = {
    context: t("Kontext", "Context"),
    input: t("Eingabe", "Input"),
    output: t("Ausgabe", "Output"),
  };
  const source = (field: string) => {
    const entries = [];
    if (v.reported[field])
      entries.push(
        t(
          v.reported.source === "offline" ? "Import" : "Gemeldet",
          v.reported.source === "offline" ? "Imported" : "Reported",
        ) +
          " " +
          shown(v.reported[field]),
      );
    const kept = v.retained?.[field];
    if (kept)
      entries.push(
        [
          t("Frühere Meldung", "Earlier report") + " " + shown(kept.value),
          kept.at && date(kept.at),
        ]
          .filter(Boolean)
          .join(" · "),
      );
    if (v.documentedLimits[field])
      entries.push(
        t("Dokumentiert", "Documented") +
          " " +
          shown(v.documentedLimits[field]),
      );
    if (v.manualLimits.includes(field))
      entries.push(t("Manuell", "Manual") + " " + shown(v[field]));
    if (
      !entries.length &&
      v[field] &&
      !(field === "context" && v.separateLimits)
    )
      entries.push(t("Standard", "Default") + " " + shown(v[field]));
    const runtime =
      field === "context"
        ? v.runtime
        : field === "input"
          ? v.runtimeInput
          : v.runtimeOutput;
    if (runtime) entries.push(t("Laufzeit", "Runtime") + " " + shown(runtime));
    return entries.join(" · ") || t("Keine Angabe", "Unspecified");
  };
  return (
    <section
      className="providerLimits"
      aria-label={t("Wirksame Grenzen", "Effective limits")}
    >
      <b>{t("Wirksame Grenzen", "Effective limits")}</b>
      <dl>
        {Object.entries(labels).map(([field, label]) => {
          const separate =
            field === "context" &&
            v.separateLimits &&
            !v.documentedLimits.context &&
            !v.runtime;
          return (
            <div key={field}>
              <dt>{label}</dt>
              <dd>
                <strong>
                  {separate
                    ? t("Getrennt", "Separate")
                    : shown(v.effectiveLimits[field])}
                </strong>
                <small>
                  {separate
                    ? t(
                        "Ein- und Ausgabe sind separat begrenzt.",
                        "Input and output have separate limits.",
                      )
                    : source(field)}
                </small>
              </dd>
            </div>
          );
        })}
      </dl>
      <CatalogNotice status={v.catalogStatus} />
      <OutputFieldInfo wire={v.wireOutput} />
      {v.reported.at && (
        <small>
          {v.reported.source === "offline"
            ? t("Importiert", "Imported")
            : t("Vom Anbieter gemeldet", "Reported by provider")}{" "}
          · {date(v.reported.at)}
        </small>
      )}
      {v.reported.params?.length ||
      v.reported.paramsRestricted ||
      v.retained?.parameters ? (
        <small>
          {v.retained?.parameters
            ? t("Früher gemeldete Parameter", "Previously reported parameters")
            : t("Gemeldete Parameter", "Reported parameters")}{" "}
          ·{" "}
          {(v.retained?.parameters?.params || v.reported.params).join(", ") ||
            t("Keine optionalen Parameter", "No optional parameters")}
        </small>
      ) : null}
      {(v.reported.deniedParams || v.retained?.deniedParams) && (
        <small>
          {t("Ausgeschlossen", "Excluded")} ·{" "}
          {[
            ...(v.reported.deniedParams || []),
            ...Object.keys(v.retained?.deniedParams || {}),
          ].join(", ")}
        </small>
      )}
      <small>
        {t(
          "Token pro Anfrage. Eingabe und Systemtext belegen gemeinsam mit der Ausgabe das verfügbare Kontextfenster. Kontingente gelten zusätzlich.",
          "Tokens per request. Input, system text and output share the available context window. Quotas also apply.",
        )}
      </small>
    </section>
  );
}

export function spendLabel(v: Obj) {
  return [
    v.input.toLocaleString(region) + " " + t("Eingabe", "input"),
    v.output.toLocaleString(region) + " " + t("Ausgabe", "output"),
    v.cost == null
      ? t("Preis unbekannt", "Unknown price")
      : v.cost.toLocaleString(region, { maximumSignificantDigits: 6 }) +
        " " +
        (v.currency || ""),
  ].join(" · ");
}

export function TestModel({
  model,
  co,
  busy,
  close,
  test,
}: {
  model: Obj;
  co: Obj;
  busy: boolean;
  close: () => void;
  test: (action: string) => Promise<void>;
}) {
  const preview = usePreview("connections/" + co.id + "/probe/preview", {
    exact: model.meta.exact,
    modelId: model.id,
    modelRev: model.rev,
    connectionRev: co.rev,
  });
  const v = preview?.value;
  return (
    <Modal title={t("Modell prüfen", "Check model")} close={close}>
      <div className="stack">
        <strong>
          {co.name} · {model.meta.exact}
        </strong>
        {preview?.error ? (
          <Issue error={preview.error} />
        ) : !v ? (
          <Busy />
        ) : !model.id ||
          v.modelId !== model.id ||
          v.modelRev !== model.rev ||
          v.connectionRev !== co.rev ? (
          <p role="alert">
            {t(
              "Die Vorschau passt nicht zum Modellprofil. Seite neu laden und Test erneut öffnen.",
              "The preview does not match the model profile. Reload the page and reopen the test.",
            )}
          </p>
        ) : (
          <>
            {v.streamRoute && v.streamRoute !== v.route ? (
              <>
                <b>{t("Einzelantwort", "Single response")}</b>
                <code className="route">{v.route}</code>
                <b>
                  {t("Streaming und Abbruch", "Streaming and cancellation")}
                </b>
                <code className="route">{v.streamRoute}</code>
              </>
            ) : (
              <code className="route">{v.route}</code>
            )}
            <p>
              {t(
                "Jede Taste sendet genau eine Testfrage. Der Anbieter kann dafür Kosten berechnen.",
                "Each button sends one test question. Your provider may charge for it.",
              )}
            </p>
            <blockquote className="providerPrompt" lang="en">
              {v.message}
            </blockquote>
            <div>
              <b>{t("Geschätztes Budget", "Estimated budget")}</b>
              <p>{spendLabel(v)}</p>
              <OutputFieldInfo wire={v.wireOutput} />
              <small>
                {t(
                  "Die Ausgabe ist auf die angezeigte Tokenzahl begrenzt. Ohne Verbrauchsmeldung bleibt die Schätzung gebucht.",
                  "Output is capped at the shown token count. Without a usage receipt the estimate remains charged.",
                )}
              </small>
            </div>
            {v.warnings?.map((w: Obj, i: number) => (
              <small key={i}>
                {t("Kontingent bald erreicht", "Approaching quota")} · {w.limit}{" "}
                · {w.key} · {t("bis", "until")} {date(w.until)}
              </small>
            ))}
            <small>
              {t(
                "Der Abbruchtest schließt den Stream beim ersten Text. Er bestätigt keinen Abbruch beim Anbieter.",
                "The cancellation test closes the stream on the first text. Provider-side cancellation cannot be verified.",
              )}
            </small>
            <div className="row wrap">
              {["chat", "stream", "cancel"].map((k, i) => (
                <Action key={k} disabled={busy} onRun={() => test(k)}>
                  {["Chat", "Streaming", t("Abbruch", "Cancellation")][i]}
                </Action>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function RemoveProvider({
  entry,
  close,
  labels,
}: {
  entry: { path: string; name: string; revision: number };
  close: () => void;
  labels: Obj;
}) {
  const { path, name, revision } = entry;
  const [check, set] = useState<Obj>();
  const [error, fail] = useState<Error>();
  useEffect(() => {
    const controller = new AbortController();
    call<Obj>(path + "/dependencies", "GET", undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) set(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e);
      });
    return () => controller.abort();
  }, [path]);
  const stale = check && check.revision !== revision;
  return (
    <Modal title={t("Entfernen prüfen", "Review removal")} close={close}>
      <div className="stack">
        <strong>{name}</strong>
        {error && <Issue error={error} />}
        {stale ? (
          <Issue
            error={t(
              "Eintrag inzwischen geändert. Erneut öffnen.",
              "Entry changed. Reopen to review.",
            )}
          />
        ) : check ? (
          check.removable ? (
            <p>
              {t(
                "Eintrag und zugehörige Freigaben entfernen? Bisherige Gespräche bleiben erhalten.",
                "Remove this entry and its grants? Existing conversations will be kept.",
              )}
            </p>
          ) : (
            <>
              <p>
                {t(
                  "Diese Zuordnungen oder laufenden Aufträge verhindern das Entfernen.",
                  "These assignments or running jobs prevent removal.",
                )}
              </p>
              <ul>
                {Object.entries({
                  models: t("Modelle", "Models"),
                  resources: t("Weitere Verweise", "Other references"),
                  groups: t("Gruppenstandards", "Group defaults"),
                  active: t("Aktive Aufträge", "Active jobs"),
                })
                  .filter(([field]) => check[field] > 0)
                  .map(([field, label]) => (
                    <li key={field}>
                      {label} · {check[field]}
                    </li>
                  ))}
                {check.services.map((service: string) => (
                  <li key={service}>
                    {t("Dienst", "Service")} · {labels[service] || service}
                  </li>
                ))}
              </ul>
              <small>
                {t(
                  "Mit „Deaktivieren“ kannst du die Nutzung sofort sperren. Zuordnungen und Einstellungen bleiben dabei erhalten.",
                  "Use Disable to block access immediately while preserving assignments and settings.",
                )}
              </small>
            </>
          )
        ) : !error ? (
          <Busy />
        ) : null}
        <div className="formbuttons">
          <button
            type="button"
            onClick={() => {
              void invalidate("connections", "catalog", "admin/state");
              close();
            }}
          >
            {t("Schließen", "Close")}
          </button>
          {check?.removable && !stale && !error && (
            <Action
              className="danger"
              onRun={async () => {
                try {
                  await del(path + "?revision=" + revision);
                  await invalidate(
                    "connections",
                    "catalog",
                    "admin/state",
                    "boot",
                  );
                  close();
                } catch (e) {
                  fail(e as Error);
                }
              }}
            >
              {t("Endgültig entfernen", "Remove permanently")}
            </Action>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function useParameterPreview(
  models: string[],
  params: Obj,
  mode: string,
  local: boolean,
  output?: number,
) {
  return usePreview("models/parameters", {
    models,
    params,
    mode: mode || "auto",
    local,
    output,
  });
}

export function ParameterValues({
  preview,
}: {
  preview: ReturnType<typeof useParameterPreview>;
}) {
  if (preview?.error) return <Issue error={preview.error} />;
  if (!preview?.value)
    return (
      <small role="status">
        {t("Prüfe Parameter …", "Checking parameters …")}
      </small>
    );
  const labels: Record<string, string> = {
    model: t("Modellprofil", "Profile"),
    group: t("Gruppe", "Group"),
    user: t("Konto", "Account"),
    request: t("Dieser Chat", "This chat"),
    mode: t("Modus", "Mode"),
  };
  const items: Obj[] = preview.value.items;
  return (
    <section
      className="providerLimits parameterPreview"
      aria-label={t("Wirksame Parameter", "Effective parameters")}
    >
      <b>{t("Wirksame Parameter", "Effective parameters")}</b>
      {items.map((item) => (
        <div key={item.id}>
          {items.length > 1 && (
            <strong>
              {item.name} · {item.provider}
            </strong>
          )}
          <dl>
            {Object.entries(item.settings).map(([field, value]) => (
              <div key={field}>
                <dt>
                  {field === "max_tokens"
                    ? item.wireOutput?.name || field
                    : field}
                </dt>
                <dd>
                  <code>{JSON.stringify(value)}</code>
                  <small>{labels[item.origin[field]]}</small>
                </dd>
              </div>
            ))}
            {item.settings.max_tokens === undefined && (
              <div>
                <dt>{t("Ausgabe", "Output")}</dt>
                <dd>
                  {t("Automatisch bis ", "Automatic, up to ")}
                  {Math.min(
                    item.effectiveLimits.output,
                    item.effectiveLimits.context,
                  ).toLocaleString(region)}
                  {item.effectiveLimits.output >=
                    item.effectiveLimits.context && (
                    <small>
                      {t(
                        "Kontextgrenze vor Abzug der Eingabe",
                        "Context ceiling before subtracting the input",
                      )}
                    </small>
                  )}
                </dd>
              </div>
            )}
          </dl>
          <OutputFieldInfo wire={item.wireOutput} />
          <CatalogNotice status={item.catalogStatus} />
        </div>
      ))}
      <small>
        {t(
          "Fehlende Parameter bleiben beim Anbieterstandard. 0 ist ein eigener Wert. Der endgültige Umfang hängt von Inhalt und Kontingenten ab.",
          "Omitted parameters use provider defaults. Zero is an explicit value. Final capacity depends on content and quotas.",
        )}
      </small>
      {items.length > 1 && (
        <small>
          {t(
            "Beim Vergleich gilt der Denkaufwand je Modell. Ein Wechsel der Modellwahl setzt Chatwerte zurück.",
            "Comparison uses each model’s own reasoning settings. Changing the model selection resets chat overrides.",
          )}
        </small>
      )}
    </section>
  );
}

export function Capacity({
  entry,
  close,
}: {
  entry: { path: string; name: string };
  close: () => void;
}) {
  const q = useData<Obj>(entry.path + "/capacity");
  const v = q.data;
  const labels: Record<string, string> = {
    messages: t("Nachrichten", "Messages"),
    input: t("Eingabetokens", "Input tokens"),
    output: t("Ausgabetokens", "Output tokens"),
    concurrent: t("Parallele Aufträge", "Concurrent jobs"),
    cost: t("Kosten", "Cost"),
    minutes: t("Minuten", "Minutes"),
    images: t("Bilder", "Images"),
    toolSeconds: t("Werkzeuge in s", "Tool seconds"),
  };
  const number = (num: number) =>
    num.toLocaleString(region, { maximumSignificantDigits: 8 });
  return (
    <Modal
      title={t("Verbrauch und Warteschlange", "Usage and queue")}
      close={close}
    >
      <div className="stack">
        <strong>{entry.name}</strong>
        {q.error ? (
          <Issue error={q.error} retry={q.refetch} />
        ) : !v ? (
          <Busy />
        ) : (
          <>
            <div className="row wrap">
              <small>
                {t("Stand", "As of")} · {date(v.at)}
              </small>
              <Action onRun={() => q.refetch()}>
                {t("Aktualisieren", "Refresh")}
              </Action>
            </div>
            <p>
              {t("Chat-Aufträge", "Chat jobs")} · {v.queue.running?.count || 0}{" "}
              {t("aktiv", "running")} · {v.queue.waiting?.count || 0}{" "}
              {t("wartend", "waiting")}
            </p>
            {v.queue.waiting?.oldest && (
              <small>
                {t(
                  "Ältester wartender Auftrag seit ",
                  "Oldest queued job since ",
                )}
                {date(v.queue.waiting.oldest)}
              </small>
            )}
            <small>
              {t("Abrechnungszeitraum", "Accounting window")} · {date(v.since)}{" "}
              – {date(v.until)}
            </small>
            <section className="providerLimits">
              <dl>
                {Object.entries(labels)
                  .filter(
                    ([k]) =>
                      !(k === "cost" && splitCurrency(v)) &&
                      (k in v.total ||
                        k in v.limits ||
                        ["messages", "concurrent"].includes(k)),
                  )
                  .map(([k, label]) => {
                    const cap = v.limits[k],
                      total = v.total[k] || 0;
                    return (
                      <div key={k}>
                        <dt>
                          {label}
                          {k === "cost" && costUnit(v)}
                        </dt>
                        <dd>
                          <strong>
                            {number(total)}
                            {cap != null ? " / " + number(cap) : ""}
                          </strong>
                          {cap != null &&
                            !(k === "cost" && v.total.unknownCost > 0) && (
                              <small>
                                {t("Verfügbar", "Available")} ·{" "}
                                {number(Math.max(0, cap - total))}
                              </small>
                            )}
                          {k !== "concurrent" && (
                            <small>
                              {t("Gemessen", "Measured")}{" "}
                              {number(v.measured[k] || 0)} ·{" "}
                              {t("Geschätzt", "Estimated")}{" "}
                              {number(v.estimated[k] || 0)} ·{" "}
                              {t("Reserviert", "Reserved")}{" "}
                              {number(v.reserved[k] || 0)}
                            </small>
                          )}
                        </dd>
                      </div>
                    );
                  })}
              </dl>
              <QuotaCosts scope={v} />
              {v.total.unknownCost > 0 && (
                <small>
                  {t("Aufträge ohne Preisangabe", "Jobs without price data")} ·{" "}
                  {v.total.unknownCost}
                </small>
              )}
            </section>
            <small>
              {t(
                "Aktive Reservierungen zählen auch über den Zeitraum hinaus. Konto- und Gruppenlimits gelten zusätzlich. Beträge werden ohne Währungsumrechnung erfasst.",
                "Reservations carry over into new windows. Account and group limits also apply. Amounts are tracked without currency conversion.",
              )}
            </small>
          </>
        )}
      </div>
    </Modal>
  );
}

import { useState } from "react";
import { ChevronDown, ChevronRight, Play } from "lucide-react";
import { date, type Obj, t } from "./api";
import { useHub } from "./state";
import { Field } from "./ui";
import { earlierProbe, modelBlock, modelStatus } from "./modelReadiness";

export function ProviderSetup({
  initial,
  items,
  selected,
  groups,
  busy,
  select,
  create,
  add,
  test,
  share,
  permissions,
  start,
}: {
  initial: boolean;
  items: Obj[];
  selected?: string;
  groups: Obj[];
  busy: boolean;
  select: (id: string) => void;
  create: () => void;
  add: () => void;
  test: (model: Obj) => void;
  share: (model: Obj) => void;
  permissions: () => void;
  start: (id: string) => void;
}) {
  const h = useHub();
  const [open, toggle] = useState(initial);
  const [choice, choose] = useState<{ connection: string; id: string }>();
  const co = open && items.find((o) => o.id === selected);
  const candidates: Obj[] = co ? co.models : [];
  const model =
    !co || choice?.connection !== co.id
      ? (candidates.find((m) => m.meta.active) ?? candidates[0])
      : candidates.find((m) => m.id === choice?.id);
  const current =
    co &&
    model &&
    h.catalog.models.some(
      (m) =>
        m.id === model.id &&
        m.connection === co.id &&
        m.connectionRev === co.rev &&
        m.rev === model.rev,
    );
  const evidence = co && co.meta.tests;
  const chat = !model
    ? undefined
    : [evidence?.chat, evidence?.stream]
        .filter((x) => x?.exact === model.meta.exact)
        .sort((a, b) => b.at - a.at)[0];
  const discovery = evidence?.models;
  const shared =
    model &&
    (model.meta.allowedGroups.length || model.meta.allowedUsers.length);
  const defaults = model
    ? groups.filter((g) => g.defaults?.model === model.id).map((g) => g.name)
    : [];
  return (
    <section className="providerSetup">
      <button
        className="setupToggle"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        {initial
          ? t("Anbieter einrichten", "Set up a provider")
          : t("Einrichtung fortsetzen", "Resume setup")}
      </button>
      {open && (
        <div className="stack tight">
          {!items.length ? (
            <div className="formbar">
              <p>
                {t(
                  "Verbinde einen Dienst. Danach kannst du ein Modell prüfen und freigeben.",
                  "Connect a service, then test and share a model.",
                )}
              </p>
              <button onClick={create}>
                {t("Ersten Anbieter verbinden", "Connect first provider")}
              </button>
            </div>
          ) : (
            <>
              <div className="cols">
                <Field
                  label={t("Verbindung für den Test", "Connection to test")}
                >
                  <select
                    value={co ? co.id : ""}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="" disabled>
                      {t("Anbieter wählen", "Choose provider")}
                    </option>
                    {items.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                        {!o.meta.active ? t(" · Inaktiv", " · Disabled") : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                {co && candidates.length > 0 && (
                  <Field label={t("Modell für den Test", "Model to test")}>
                    <select
                      value={model?.id || ""}
                      onChange={(e) =>
                        choose({ connection: co.id, id: e.target.value })
                      }
                    >
                      {!model && (
                        <option value="" disabled>
                          {t("Modell wählen", "Choose model")}
                        </option>
                      )}
                      {candidates.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} · {m.meta.exact}
                          {!m.meta.active ? t(" · Inaktiv", " · Disabled") : ""}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
              {co && (
                <>
                  <small>
                    {co.external
                      ? t("Externe Verarbeitung", "External processing")
                      : t("Internes Ziel", "Internal destination")}{" "}
                    · {co.meta.url}
                  </small>
                  <dl className="providerEvidence">
                    <div>
                      <dt>{t("Modellliste", "Model list")}</dt>
                      <dd>
                        {!discovery
                          ? t("Ungeprüft", "Untested")
                          : (discovery.ok
                              ? t("Abgerufen", "Retrieved")
                              : t(
                                  "Nicht verfügbar · manuelle Modell-ID möglich",
                                  "Unavailable · enter a model ID manually",
                                )) +
                            " · " +
                            date(discovery.at)}
                      </dd>
                    </div>
                    {model && (
                      <>
                        <div>
                          <dt>{t("Antwortprobe", "Response check")}</dt>
                          <dd>
                            {!chat
                              ? t("Ungeprüft", "Untested")
                              : (earlierProbe(chat, model)
                                  ? t(
                                      "Älteres Profil · erneut prüfen",
                                      "Earlier profile · test again",
                                    )
                                  : chat.ok
                                    ? t("Erfolgreich", "Passed")
                                    : t("Fehlgeschlagen", "Failed")) +
                                " · " +
                                date(chat.at)}
                          </dd>
                        </div>
                        <div>
                          <dt>{t("Modellfreigabe", "Model access")}</dt>
                          <dd>
                            {!shared
                              ? t("Nur Administration", "Administrators only")
                              : [
                                  model.meta.allowedGroups.length === 1
                                    ? t("1 Gruppe", "1 group")
                                    : model.meta.allowedGroups.length > 0
                                      ? model.meta.allowedGroups.length +
                                        t(" Gruppen", " groups")
                                      : null,
                                  model.meta.allowedUsers.length === 1
                                    ? t("1 Konto", "1 account")
                                    : model.meta.allowedUsers.length > 0
                                      ? model.meta.allowedUsers.length +
                                        t(" Konten", " accounts")
                                      : null,
                                ]
                                  .filter(Boolean)
                                  .join(", ")}
                            {defaults.length > 0 &&
                              " · " +
                                t("Standard für ", "Default for ") +
                                defaults.join(", ")}
                          </dd>
                        </div>
                      </>
                    )}
                  </dl>
                  {model && modelStatus(model.meta) && (
                    <small className="providerAdvisory">
                      {modelStatus(model.meta)}
                    </small>
                  )}
                  {!co.meta.active ||
                  co.canProbe === false ||
                  (model && !current) ? (
                    <p role="status">
                      {t(
                        "Konto, Verbindung und Modell müssen für das ausgewählte Ziel freigeschaltet sein.",
                        "Your account, connection and model must all have access to the selected destination.",
                      )}
                    </p>
                  ) : (
                    model && (
                      <small>
                        {t(
                          "Ein Testchat öffnet einen neuen Chat. Prüfe Ziel und Eingabe vor dem Senden. Für Probe und Chat können Kosten entstehen.",
                          "A test chat opens a new conversation. Check the destination and message before sending. Both the probe and chat may incur charges.",
                        )}
                      </small>
                    )
                  )}
                  <div className="row wrap">
                    {model ? (
                      <>
                        <button
                          disabled={busy || !current}
                          onClick={() => test(model)}
                        >
                          {t("Antwort prüfen", "Check response")}
                        </button>
                        <button disabled={busy} onClick={() => share(model)}>
                          {t("Freigabe bearbeiten", "Edit access")}
                        </button>
                        <button onClick={permissions}>
                          {t(
                            "Gruppen und Standardmodell",
                            "Groups and default model",
                          )}
                        </button>
                        <button
                          className="primary"
                          disabled={
                            busy || !current || !!modelBlock(model.meta)
                          }
                          onClick={() => start(model.id)}
                        >
                          <Play />
                          {t("Testchat starten", "Start test chat")}
                        </button>
                      </>
                    ) : (
                      <button disabled={busy} onClick={add}>
                        {t("Modell-ID eintragen", "Enter model ID")}
                      </button>
                    )}
                  </div>
                  {!!(
                    co.meta.allowedGroups.length ||
                    co.meta.allowedUsers.length ||
                    co.meta.restricted
                  ) && (
                    <small>
                      {t(
                        "Die Verbindung schränkt die Modellfreigabe zusätzlich ein. Unter Konten die wirksamen Rechte prüfen.",
                        "Connection access limits model sharing. Review effective permissions under Accounts.",
                      )}
                    </small>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

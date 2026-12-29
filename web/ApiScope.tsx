import { type Obj, t } from "./api";
import { useHub } from "./state";
import { CheckBox, Action, Field, Issue } from "./ui";

export function ApiSummary({ session }: { session: Obj }) {
  const h = useHub();
  const scope = session.apiScope;
  if (!scope) return null;
  const models = h.catalog.models.filter(
    (m) =>
      scope.models.includes(m.id) &&
      !m.personal &&
      !(scope.localOnly && m.external),
  );
  const usable = h.can("api") && h.can("chat");
  return (
    <details>
      <summary>
        {t("API-Berechtigungen", "API permissions")} · {models.length} /{" "}
        {scope.models.length} {t("Modelle", "models")}
      </summary>
      <small>
        {usable
          ? t("Textchat", "Text chat")
          : t("API-Zugriff gesperrt", "API access disabled")}
        {usable && scope.actions.includes("export") && h.can("export")
          ? " · " + t("Export", "Export")
          : ""}
        {" · "}
        {scope.localOnly
          ? t("Nur lokal", "Local only")
          : t(
              "Externe Ziele mit Bestätigung",
              "External destinations with approval",
            )}
      </small>
      {models.map((m) => (
        <small
          key={m.id}
          style={{ display: "block", overflowWrap: "anywhere" }}
        >
          {m.name} · {m.provider} ·{" "}
          {m.external ? t("Extern", "External") : t("Lokal", "Local")}
        </small>
      ))}
      {models.length < scope.models.length && (
        <small>
          {t(
            "Ein Teil der Auswahl ist nicht mehr verfügbar.",
            "Part of the selection is no longer available.",
          )}
        </small>
      )}
      <small style={{ display: "block" }}>
        {t("Audit-Referenz", "Audit reference")} · {session.reference}
      </small>
    </details>
  );
}

export function ApiForm({
  api,
  change,
  submit,
}: {
  api: Obj;
  change: (values: Obj) => void;
  submit: () => Promise<void>;
}) {
  const h = useHub();
  const models = h.catalog.models.filter(
    (m) => !m.personal && !(api.localOnly && m.external),
  );
  const stale = api.models.some((id: string) => {
    const m = models.find((m) => m.id === id);
    const rev = api.revisions[id];
    return !m || !rev || rev[0] !== m.rev || rev[1] !== m.connectionRev;
  });
  const eligible = models.filter((m) => api.models.includes(m.id));
  const external = eligible.some((m) => m.external);
  return (
    <div className="stack">
      <p>
        {t(
          "Nur Textchats dieses Schlüssels. Keine Browserchats, Dateien, Werkzeuge, Erinnerungen oder persönlichen Modellverbindungen.",
          "Only text chats created with this key. No browser chats, files, tools, memories or personal connections.",
        )}
      </p>
      <Field label={t("Bezeichnung", "Label")}>
        <input
          maxLength={70}
          value={api.name}
          onChange={(e) => change({ ...api, name: e.target.value })}
        />
      </Field>
      <Field label={t("Gültigkeit in Tagen", "Expires in days")}>
        <input
          min={1}
          max={90}
          type="number"
          value={api.days}
          onChange={(e) => change({ ...api, days: Number(e.target.value) })}
        />
      </Field>
      <CheckBox
        label={t(
          "Nur lokale Modelle ohne Weiterleitung",
          "Only local models without forwarding",
        )}
        value={api.localOnly}
        onChange={(localOnly) => {
          const retained = models.filter(
            (m) => api.models.includes(m.id) && !(localOnly && m.external),
          );
          change({
            ...api,
            localOnly,
            models: retained.map((m) => m.id),
            revisions: Object.fromEntries(
              retained.map((m) => [m.id, api.revisions[m.id]]),
            ),
          });
        }}
      />
      <strong>
        {t("Zugelassene Modelle", "Permitted models")} · {api.models.length}
      </strong>
      {!models.length && (
        <small>
          {t(
            "Keine passenden zentralen Modelle verfügbar.",
            "No matching centrally configured models available.",
          )}
        </small>
      )}
      <div
        className="stack tight"
        style={{
          maxHeight: "28dvh",
          overflow: "auto",
          overflowWrap: "anywhere",
        }}
      >
        {models.map((m) => (
          <CheckBox
            key={m.id}
            label={
              <>
                {m.name} · {m.provider}
                <small style={{ display: "block" }}>
                  {m.external ? t("Extern", "External") : t("Lokal", "Local")} ·{" "}
                  {m.exact} · {m.target}
                </small>
              </>
            }
            value={api.models.includes(m.id)}
            disabled={api.models.length >= 200 && !api.models.includes(m.id)}
            onChange={(v) => {
              const revisions = { ...api.revisions };
              if (v) revisions[m.id] = [m.rev, m.connectionRev];
              else delete revisions[m.id];
              change({ ...api, revisions, models: Object.keys(revisions) });
            }}
          />
        ))}
      </div>
      {stale && (
        <>
          <Issue
            error={t(
              "Modell oder Ziel hat sich geändert. Auswahl erneut prüfen.",
              "Model or destination changed. Review the selection again.",
            )}
          />
          <button onClick={() => change({ ...api, models: [], revisions: {} })}>
            {t("Auswahl zurücksetzen", "Clear selection")}
          </button>
        </>
      )}
      {external && (
        <small>
          {t(
            "Externe Ziele erfordern für jede Nachricht die Freigabe des Plans. Prüfe Ziel, Preis und Budget in deiner Anwendung.",
            "External destinations require plan approval for every message. Review the destination, price and budget in your client.",
          )}
        </small>
      )}
      {h.can("export") && (
        <CheckBox
          label={t(
            "Export der mit diesem Schlüssel erstellten Chats erlauben",
            "Allow export of chats created with this key",
          )}
          value={api.actions.includes("export")}
          onChange={(v) =>
            change({ ...api, actions: v ? ["chat", "export"] : ["chat"] })
          }
        />
      )}
      <Action
        className="primary"
        disabled={
          !api.models.length ||
          stale ||
          !String(api.name).trim() ||
          !Number.isInteger(api.days) ||
          api.days < 1 ||
          api.days > 90
        }
        onRun={submit}
      >
        {t("Schlüssel erzeugen", "Create key")}
      </Action>
    </div>
  );
}

import { RefreshCw, ShieldCheck } from "lucide-react";
import { date, size, t, useData, type Obj } from "./api";
import { Busy, Issue } from "./ui";

function Cleanup({ status }: { status?: Obj }) {
  const categories: Record<string, string> = {
    visits: t("Zuletzt geöffnete Dateien", "Recently opened files"),
    indexes: t("Suchindizes", "Search indexes"),
    sessions: t("Sitzungen und API-Zugänge", "Sessions and API access"),
    tickets: t("Einmalcodes", "One-time codes"),
    grants: t("Freigaben", "Permissions"),
    resources: t("Temporäre Inhalte", "Temporary items"),
    memories: t("Erinnerungen", "Memories"),
    approvals: t("Bestätigungen", "Approvals"),
    public_links: t("Öffentliche Textlinks", "Public text links"),
    drafts: t("Entwürfe", "Drafts"),
    edits: t("Änderungsvorschläge", "Change proposals"),
    audit: t("Audit-Ereignisse", "Audit events"),
    notifications: t("Benachrichtigungen", "Notifications"),
    trash: t("Papierkorb", "Trash"),
  };
  return (
    <div className="stack tight">
      <h3>{t("Automatische Bereinigung", "Automatic cleanup")}</h3>
      {status ? (
        <>
          <p>
            {t("Letzter Lauf", "Last run")} {date(status.at)} ·{" "}
            {status.durationMs} ms
            {" · "}
            {status.deleted} {t("direkt gelöscht", "directly deleted")}
            {" · "}
            {status.changed} {t("Änderungen insgesamt", "total changes")}
          </p>
          {!status.recent && (
            <p role="status">
              {t(
                "Seit über drei Minuten kein aktueller Lauf. Dienst und Serverzeit prüfen.",
                "No recent sweep for over three minutes. Check the service and server clock.",
              )}
            </p>
          )}
          {status.last && (
            <details>
              <summary>
                {t("Letzte Löschung", "Last deletion")} {date(status.last.at)} ·{" "}
                {status.last.total}
              </summary>
              <div className="rights">
                {Object.keys(status.last.counts).map((kind) => (
                  <div key={kind}>
                    <span>
                      {categories[kind] || t("Weitere Einträge", "Other items")}
                    </span>
                    <span>{status.last.counts[kind]}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      ) : (
        <p>{t("Bisher kein Nachweis", "No record yet")}</p>
      )}
      <p className="caption">
        {t(
          "Die Bereinigung läuft etwa jede Minute. Änderungen umfassen auch abhängige Datensätze. Aufbewahrungsfristen unter Richtlinien einstellen. Ausgelagerte Archive separat verwalten.",
          "Cleanup runs about once a minute. Changes also include dependent records. Adjust retention under Policies. Manage off-site archives separately.",
        )}
      </p>
    </div>
  );
}

export default function Backup() {
  const { data, error, refetch } = useData<Obj>("admin/backups", 60000);
  if (error) return <Issue error={error} retry={refetch} />;
  if (!data) return <Busy />;
  const labels: Record<string, string> = {
    backup: t("Sicherung", "Backup"),
    verify: t("Archivprüfung", "Archive verification"),
    policy: t("Rechte und Löschungen", "Permissions and deletions"),
    policy_verify: t(
      "Prüfung des Rechtestands",
      "Permissions archive verification",
    ),
    restore: t("Wiederherstellung", "Recovery"),
    drill: t("Offline-Wiederherstellungsprobe", "Offline recovery drill"),
    key: t("Tresorschlüssel gesichert", "Vault key saved"),
  };
  return (
    <section className="stack wide">
      <div className="subheading">
        <h2>{t("Sicherungen", "Backups")}</h2>
        <button onClick={() => void refetch()}>
          <RefreshCw />
          {t("Aktualisieren", "Refresh")}
        </button>
      </div>
      <p className="caption">
        SQLite · {t("Schema", "Schema")} {data.schema} ·{" "}
        {data.size == null
          ? t("Datenbankgröße unbekannt", "Database size unavailable")
          : size(data.size)}{" "}
        ·{" "}
        {data.free == null
          ? t("Freier Speicher unbekannt", "Free space unavailable")
          : size(data.free) + " " + t("frei", "free")}
      </p>
      <div className="dataList">
        {[
          "backup",
          "verify",
          "policy",
          "policy_verify",
          "drill",
          "restore",
        ].map((key) => {
          const last = data.last[key];
          return (
            <div key={key} className="entry">
              <div className="entryName">
                <strong>{labels[key]}</strong>
                <small>
                  {last
                    ? date(last.at)
                    : t("Bisher kein Nachweis", "No record yet")}
                </small>
                {key === "drill" && last?.policy && (
                  <small>
                    {t("Rechtestand", "Policy snapshot")} {date(last.policy)}
                  </small>
                )}
              </div>
              {last && (
                <span>
                  {size(last.bytes)} · {t("Stand", "Snapshot")}{" "}
                  {date(last.snapshot)}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {data.last.backup && (
        <p className="caption">
          {data.last.drill?.snapshot === data.last.backup.snapshot &&
          data.last.drill?.policy === data.last.policy?.snapshot
            ? t(
                "Die Probe umfasst die zuletzt erfassten Daten- und Rechtestände.",
                "The drill used the last recorded data and policy snapshots.",
              )
            : t(
                "Für die zuletzt erfassten Stände fehlt noch eine gemeinsame Probe.",
                "A combined drill for the latest recorded snapshots is still missing.",
              )}
        </p>
      )}
      <Cleanup status={data.cleanup} />
      <div className="stack tight">
        <div className="row">
          <ShieldCheck />
          <h3>{t("Am Server sichern", "Back up on the server")}</h3>
        </div>
        <p>
          {t(
            "Das Wartungswerkzeug verschlüsselt die Sicherung und fragt das Passwort im Terminal ab. Archiv und Tresorschlüssel getrennt aufbewahren. Für jede Sicherung einen neuen Dateinamen wählen.",
            "The maintenance tool prompts for a password and encrypts the archive. Keep the vault key separate. Use a new filename for each backup.",
          )}
        </p>
        <code className="route">
          docker compose run --rm ops backup /backups/chatbob.cba
        </code>
        <code className="route">
          docker compose run --rm ops verify /backups/chatbob.cba
        </code>
        <code className="route">
          docker compose run --rm ops checkpoint /backups/rechte.cbp
        </code>
        <code className="route">
          docker compose run --rm ops verify /backups/rechte.cbp --policy
        </code>
        <code className="route">
          docker compose run --rm ops key-backup /backups/tresor.cvk
        </code>
        <code className="route">
          docker compose run --rm ops drill /backups/chatbob.cba --policy
          /backups/rechte.cbp --vault /backups/tresor.cvk
        </code>
        <p className="caption">
          {t(
            "Rechtestand nach Widerrufen, Löschungen und Aufträgen erneuern und auslagern. Für Daten und Rechtestand dasselbe Passwort verwenden, für den Tresor ein eigenes. Die Probe prüft alle drei Archive isoliert und entfernt die Testkopie.",
            "Refresh and store permissions off-site after revocations, deletions and jobs. Use one password for data and permissions and a separate one for the vault. The drill checks all three archives in isolation and removes its test copy.",
          )}
        </p>
        <p className="caption">
          {t(
            "Anleitung für Schlüssel, Wiederherstellung und Rückkehr zur vorherigen Version in docs/OPERATIONS.md. Die Zeitstempel belegen den jeweiligen Lauf. Die Verfügbarkeit ausgelagerter Kopien wird hier nicht geprüft.",
            "See docs/OPERATIONS.md for key storage, restore and rollback. Timestamps confirm a recorded run. Off-site copies are not checked here.",
          )}
        </p>
      </div>
      {data.events.length > 0 && (
        <div className="stack tight">
          <h3>{t("Wartungsverlauf", "Maintenance history")}</h3>
          <div className="rights">
            {data.events.map((ev: Obj, i: number) => (
              <div key={i}>
                <span>{labels[ev.action.slice(4)]}</span>
                <span>
                  {date(ev.at)} · {ev.result}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

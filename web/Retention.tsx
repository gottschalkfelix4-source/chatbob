import { type Obj, date, size, t } from "./api";
import { Field, Action } from "./ui";

export const retentionDays = {
  trash: 30,
  drafts: 14,
  edits: 14,
  audit: 90,
  notifications: 90,
  visits: 30,
  indexes: 0,
};

const labels = (): Record<string, string> => ({
  trash: t("Papierkorb", "Trash"),
  drafts: t("Entwürfe", "Drafts"),
  edits: t("Änderungsvorschläge", "Proposals"),
  audit: "Audit",
  notifications: t("Benachrichtigungen", "Notifications"),
  visits: t("Zuletzt geöffnete Dateien", "Recently opened files"),
  indexes: t("Suchindizes", "Search indexes"),
});

export function removalWarning(impact: Obj) {
  const count = Object.values(impact.rules).reduce<number>(
    (n, item) => n + (item as Obj).additional,
    0,
  );
  return t(
    "Kürzere Fristen gelten auch für vorhandene Daten. Bei der nächsten Bereinigung wären zurzeit " +
      count +
      " zusätzliche Einträge fällig. Im Papierkorb wären insgesamt " +
      impact.trash.versions +
      " Versionen betroffen. Fortfahren?",
    "Shorter periods also apply to existing data. The next cleanup would currently remove " +
      count +
      " additional entries. A total of " +
      impact.trash.versions +
      " versions would expire in the trash. Continue?",
  );
}

function days(n: number | null) {
  return n === null
    ? t("Prüfen", "Check")
    : n === 0
      ? t("Ohne Frist", "No expiry")
      : n + " d";
}

export default function Retention({
  value,
  impact,
  edit,
  preview,
}: {
  value: Obj;
  impact?: Obj;
  edit: (key: string, n: number | string) => void;
  preview: () => Promise<unknown>;
}) {
  const names = labels();
  const columns = [
    t("Bereich", "Category"),
    t("Bisher", "Current"),
    t("Geplant", "Proposed"),
    t("Bestand", "Records"),
    t("Fällig", "Due"),
    t("Neu fällig", "Newly due"),
  ];
  return (
    <>
      <h3>{t("Aufbewahrung in Tagen", "Retention in days")}</h3>
      <div className="cols">
        {Object.entries(retentionDays).map(([k, initial]) => (
          <Field key={k} label={names[k]}>
            <input
              type="number"
              required
              min={k === "indexes" ? 0 : 1}
              max={k === "visits" ? 30 : 3650}
              data-setting={k}
              value={value[k] ?? initial}
              onChange={(e) =>
                edit(k, e.target.value === "" ? "" : Number(e.target.value))
              }
            />
          </Field>
        ))}
      </div>
      <small>
        {t(
          "Zuletzt geöffnete Dateien werden höchstens 30 Tage vermerkt. Bei Suchindizes bedeutet 0 keine zeitgesteuerte Löschung. Eine Frist entfernt nur die abgeleiteten Indizes ab Erstellung. Dateien bleiben erhalten. Eine spätere semantische Suche kann einen neuen, freizugebenden Aufruf benötigen.",
          "Recent file activity is kept for up to 30 days. For indexes, 0 disables time-based removal. Expiry applies only to indexes from their creation date. Files remain available. A later semantic search may require a new approved request.",
        )}
      </small>
      <div className="row wrap">
        <Action onRun={preview}>
          {t("Löschvorschau aktualisieren", "Preview cleanup")}
        </Action>
      </div>
      {impact && (
        <section aria-live="polite" className="stack tight retentionReview">
          <h3>
            {t("Löschvorschau", "Cleanup preview")} · {date(impact.at)}
          </h3>
          <div className="tableWrap opsTable" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {columns.map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(impact.rules as Record<string, Obj>).map(
                  ([key, row]) => (
                    <tr key={key}>
                      <th scope="row">{names[key]}</th>
                      {[
                        days(row.before),
                        days(row.days),
                        row.total,
                        row.due,
                        row.additional > 0 ? (
                          <span className="tag warn">+{row.additional}</span>
                        ) : (
                          0
                        ),
                      ].map((value, index) => (
                        <td key={columns[index + 1]}>
                          <span className="retentionLabel" aria-hidden="true">
                            {columns[index + 1]}
                          </span>
                          {value}
                        </td>
                      ))}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          <small>
            {t(
              "Fällige Papierkorbeinträge mit untergeordneten Inhalten",
              "Due trash including nested items",
            )}{" "}
            · {impact.trash.resources} {t("Objekte", "items")} ·{" "}
            {impact.trash.versions} {t("Versionen", "versions")} ·{" "}
            {size(impact.trash.bytes)}
          </small>
          <small>
            {t(
              "Momentaufnahme mit den vorgeschlagenen Fristen. Die Tabelle zählt unmittelbare Treffer je Regel. Abhängige Daten können gleichzeitig entfallen. Diese Vorschau löscht nichts.",
              "Snapshot under the proposed settings. Each row counts direct matches for one rule. Dependent records may be removed at the same time. This preview deletes nothing.",
            )}
          </small>
        </section>
      )}
    </>
  );
}

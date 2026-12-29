import { useEffect, useState } from "react";
import { ArrowRightLeft, Download, FileUp, TicketX } from "lucide-react";
import {
  call,
  date,
  good,
  invalidate,
  post,
  readableState,
  run,
  saveText,
  size,
  t,
  type Obj,
} from "./api";
import { Action, Busy, CheckBox, Field, Issue, Modal } from "./ui";
import { useHub } from "./state";

type Close = { close: () => void };
const root = "admin/accounts/";
const refresh = () =>
  invalidate("admin", "boot", "catalog", "items", "sessions", "oidc");

function Import({ close }: Close) {
  const [csv, source] = useState("");
  const [preview, review] = useState<Obj>();
  const [result, done] = useState<Obj>();
  const [busy, working] = useState(false);
  const [confirm, approve] = useState(false);
  const labels: Record<string, string> = {
    ready: t("Bereit", "Ready"),
    invalid: t("Adresse oder Name prüfen", "Check email or name"),
    invited: t("Bereits eingeladen", "Already invited"),
    group: t("Gruppe prüfen", "Check group"),
    duplicate: t("Mehrfach in der Datei", "Duplicate in file"),
    exists: t("Konto vorhanden", "Existing account"),
  };
  function reset(text: string) {
    source(text);
    review(undefined);
    approve(false);
  }
  function finish() {
    if (
      !busy &&
      (!result ||
        window.confirm(
          t(
            "Die Einmalcodes sind nach dem Schließen nicht mehr sichtbar. Fortfahren?",
            "You cannot view the one-time codes again after closing. Continue?",
          ),
        ))
    )
      close();
  }
  return (
    <Modal
      title={t("Konten importieren", "Import accounts")}
      close={finish}
      size="medium"
    >
      {result ? (
        <div className="stack">
          <h3>
            {result.created.length}{" "}
            {result.created.length === 1
              ? t("Konto angelegt", "account created")
              : t("Konten angelegt", "accounts created")}{" "}
            · {result.skipped} {t("übersprungen", "skipped")}
          </h3>
          <p>
            {t(
              "Jeder Person nur ihren eigenen Code sicher übermitteln. Über „Passwort vergessen?“ legt sie das erste Passwort an. Neue Codes können in der Kontenliste erstellt werden.",
              "Send each person only their own code through a secure channel. They set an initial password via “Forgot password?”. You can issue replacement codes from the accounts list.",
            )}
          </p>
          <strong>
            {t("Gültig bis", "Valid until")} {date(result.expires)}
          </strong>
          {result.created.map((row: Obj) => (
            <div className="stack tight" key={row.email}>
              <span>{row.email}</span>
              <code className="route">{row.code}</code>
            </div>
          ))}
          <button disabled={busy} onClick={finish}>
            {t("Schließen", "Close")}
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            working(true);
            run(async () => {
              try {
                if (!preview) {
                  review(await post(root + "import/preview", { csv }));
                  return;
                }
                if (!confirm) return;
                const batch = await post(root + "import/apply", {
                  csv,
                  ticket: preview.ticket,
                  confirm,
                });
                done(batch);
                reset("");
                await refresh();
              } catch (error) {
                review(undefined);
                approve(false);
                throw error;
              } finally {
                working(false);
              }
            });
          }}
        >
          <p>
            {t(
              "UTF-8, bis 200 Zeilen und 256 KiB. Gruppen mit | trennen. Die Gruppe Alle gilt automatisch. Bestehende Konten und Einladungen bleiben unverändert.",
              "UTF-8, up to 200 rows and 256 KiB. Separate groups with |. Everyone is included automatically. Existing accounts and invitations stay unchanged.",
            )}
          </p>
          <Field label={t("CSV-Datei auswählen", "Choose CSV file")}>
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (!file) return;
                reset("");
                working(true);
                run(async () => {
                  try {
                    if (file.size > 262144)
                      throw new Error(
                        t("Datei größer als 256 KiB", "File exceeds 256 KiB"),
                      );
                    reset(
                      new TextDecoder("utf-8", { fatal: true }).decode(
                        await file.arrayBuffer(),
                      ),
                    );
                  } finally {
                    working(false);
                  }
                });
              }}
            />
          </Field>
          <Field
            label={t("CSV-Inhalt", "CSV contents")}
            hint={t(
              "Keine Passwörter oder Schlüssel eingeben.",
              "Do not include passwords or keys.",
            )}
          >
            <textarea
              rows={5}
              value={csv}
              disabled={busy}
              required
              maxLength={262144}
              spellCheck={false}
              onChange={(e) => reset(e.target.value)}
              placeholder={
                "email,name,groups\nlena@example.test,Lena,Redaktion|Planung"
              }
            />
          </Field>
          {preview && (
            <>
              <h3>
                {preview.ready} {t("bereit", "ready")} · {preview.skipped}{" "}
                {t("übersprungen", "skipped")}
              </h3>
              <div className="dataList">
                {preview.rows.map((row: Obj) => (
                  <div className="entry" key={row.line}>
                    <small>{row.line}</small>
                    <div className="entryName">
                      <strong>{row.name}</strong>
                      <small>
                        {row.email} · {Object.values(row.groups).join(", ")}
                      </small>
                    </div>
                    <span>{labels[row.state]}</span>
                  </div>
                ))}
              </div>
              {!!preview.ready && (
                <CheckBox
                  value={confirm}
                  onChange={approve}
                  label={t(
                    "Nur bereite Zeilen als aktive Benutzerkonten mit den angezeigten Gruppen anlegen und einmalige Startcodes erstellen.",
                    "Create active user accounts for ready rows only, with the displayed groups and one-time setup codes.",
                  )}
                />
              )}
            </>
          )}
          <div className="formbuttons">
            {preview && (
              <button type="button" disabled={busy} onClick={() => reset(csv)}>
                {t("Zurück", "Back")}
              </button>
            )}
            <button
              className="primary"
              type="submit"
              disabled={busy || !csv || (!!preview && !confirm)}
            >
              {preview
                ? t("Konten anlegen", "Create accounts")
                : t("Vorschau", "Preview")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Impact({ plan }: { plan: Obj }) {
  const labels: Record<string, string> = {
    objects: t("Betroffene Objekte", "Affected objects"),
    versionsBytes: t("Versionen", "Versions"),
    excluded: t("Von der Übergabe ausgeschlossen", "Excluded from transfer"),
    shares: t("Freigaben", "Shares"),
    services: t("Dienstzuweisungen", "Service mappings"),
    project: t("Projekte", "Projects"),
    file: t("Dateien", "Files"),
    collection: t("Sammlungen", "Collections"),
    assistant: t("Assistenten", "Assistants"),
    template: t("Vorlagen", "Templates"),
    sessions: t("Sitzungen und API-Schlüssel", "Sessions and API keys"),
    tasks: t("Aufgaben", "Tasks"),
    memories: t("Erinnerungen", "Memories"),
    notifications: t("Benachrichtigungen", "Notifications"),
    approvals: t("Freigabeentscheidungen", "Approval records"),
    credentials: t("Tresoreinträge", "Vault records"),
    linked: t(
      "Abhängige Objekte anderer Konten",
      "Dependent objects in other accounts",
    ),
    externalTasks: t("Betroffene fremde Zeitpläne", "Other affected schedules"),
    otherVersions: t(
      "Verbleibende Beiträge in fremden Versionen",
      "Contributions retained in other owners’ versions",
    ),
  };
  const reasons: Record<string, string> = {
    noTeam: t(
      "Keine dauerhaft für dieses Team zur Bearbeitung und zum Download freigegebenen Inhalte gefunden.",
      "No permanently editable and downloadable content for this team was found.",
    ),
    quota: t(
      "Das Kontingent der empfangenden Person reicht nicht aus.",
      "Recipient quota is insufficient.",
    ),
    archive: t(
      "Vor dem Löschen das Konto unter „Rechte und Konto“ archivieren.",
      "Archive the account under Permissions and account before deleting it.",
    ),
    notPending: t(
      "Nur ausstehende Benutzerkonten ohne eigene Ressourcen können abgelehnt werden.",
      "You can only reject pending users without resources.",
    ),
    oidc: t(
      "Vor dem Löschen die zentrale Anmeldung unter SSO abschalten.",
      "Disable SSO before deleting this account.",
    ),
    push: t(
      "Zuerst den betroffenen Browser-Push-Schlüssel in der Aufgabenverwaltung entfernen.",
      "Remove the affected browser push key in task administration first.",
    ),
    email: t(
      "Den E-Mail-Dienst für Aufgaben zuerst ändern oder deaktivieren.",
      "Change or disable the task email service first.",
    ),
    active: t(
      "Laufende Vorgänge zuerst beenden und deren Wirkung prüfen.",
      "Stop running operations and verify their effects first.",
    ),
    otherOwners: t(
      "Das Konto besitzt Projekte mit Inhalten anderer Personen. Zuerst übergeben oder die Inhalte von ihren Eigentümern verschieben lassen.",
      "Projects contain other members’ data. Transfer eligible projects or ask those owners to move their items first.",
    ),
    lastAdmin: t(
      "Die letzte aktive Administration muss erhalten bleiben.",
      "The last active administrator must remain available.",
    ),
  };
  return (
    <div className="stack tight">
      <h3>{t("Auswirkungen", "Impact")}</h3>
      {plan.blocked.map((k: string) => (
        <Issue key={k} error={reasons[k] || k} />
      ))}
      <div className="rights">
        {Object.entries(plan.counts).map(([k, v]) =>
          v !== 0 || k === "objects" ? (
            <div key={k}>
              <span>{labels[k] || k}</span>
              <strong>
                {k === "versionsBytes" ? size(Number(v)) : String(v)}
              </strong>
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

function Lifecycle({ data, close }: { data: Obj } & Close) {
  const hub = useHub();
  const choices: Obj[] = data.users.filter((x: Obj) => x.id !== hub.user.id);
  const [source, select] = useState("");
  const [action, choose] = useState("transfer");
  const [target, to] = useState("");
  const [plan, review] = useState<Obj>();
  const [confirm, accept] = useState(false);
  const [email, fill] = useState("");
  const [busy, working] = useState(false);
  const account = choices.find((u) => u.id === source);
  const transfer = action === "transfer";
  const title = transfer
    ? t("Teamdaten übergeben", "Transfer team data")
    : action === "decline"
      ? t("Antrag ablehnen", "Reject request")
      : t("Konto endgültig löschen", "Permanently delete account");
  function reset() {
    review(undefined);
    accept(false);
    fill("");
  }
  const path = root + source + "/";
  return (
    <Modal
      title={t("Konten und Eigentum", "Accounts and ownership")}
      close={() => {
        if (!busy) close();
      }}
      size="medium"
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!account || busy) return;
          const payload = { action, target: transfer ? target : "" };
          working(true);
          run(async () => {
            try {
              if (!plan) {
                review(await post(path + "preview", payload));
                return;
              }
              if (!confirm || !plan.ticket) return;
              await post(path + "apply", {
                ...payload,
                email,
                confirm,
                ticket: plan.ticket,
              });
              good(t("Änderung übernommen", "Change applied"));
              close();
              await refresh();
            } catch (error) {
              reset();
              throw error;
            } finally {
              working(false);
            }
          });
        }}
      >
        <Field label={t("Konto", "Account")}>
          <select
            required
            disabled={busy}
            value={source}
            onChange={(e) => {
              select(e.target.value);
              to("");
              reset();
            }}
          >
            <option value="">{t("Konto auswählen", "Select account")}</option>
            {choices.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.email} · {readableState(a.state)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("Aktion", "Action")}>
          <select
            disabled={busy}
            value={action}
            onChange={(e) => {
              choose(e.target.value);
              reset();
            }}
          >
            <option value="transfer">
              {t("Teamdaten übergeben", "Transfer team data")}
            </option>
            <option value="decline">
              {t("Ausstehenden Antrag ablehnen", "Reject pending request")}
            </option>
            <option value="delete">
              {t("Archiviertes Konto löschen", "Delete archived account")}
            </option>
          </select>
        </Field>
        {transfer ? (
          <>
            <Field
              label={t("Neue Eigentümerin oder neuer Eigentümer", "New owner")}
            >
              <select
                required
                disabled={busy}
                value={target}
                onChange={(e) => {
                  to(e.target.value);
                  reset();
                }}
              >
                <option value="">
                  {t("Aktives Konto auswählen", "Select an active account")}
                </option>
                {data.users
                  .filter((u: Obj) => u.id !== source && u.state === "active")
                  .map((u: Obj) => (
                    <option key={u.id} value={u.id}>
                      {u.name} · {u.email}
                    </option>
                  ))}
              </select>
            </Field>
            <p>
              {t(
                "Alle zulässigen Teamdaten wechseln den Besitzer. Die Person muss über eine benannte Gruppe bereits dauerhaft bearbeiten und herunterladen dürfen. Projekte mit Chats bleiben ausgenommen. Private Daten und Zugangsdaten werden nie übertragen.",
                "All eligible team items change owner. A named group must already grant the recipient permanent edit and download rights. Projects containing chats are excluded. Private data and credentials are never transferred.",
              )}
            </p>
          </>
        ) : (
          <p>
            {t(
              "Das Konto verliert sämtliche Zugänge. Eigene Inhalte und Geheimnisse werden endgültig entfernt. Zuvor benötigte Teamdaten übergeben. Beiträge in fremden Dokumenten und Verbrauchsnachweise können mit einem technischen Verweis erhalten bleiben. Externe Sicherungen separat behandeln.",
              "Access ends and owned content and secrets are permanently removed. Transfer needed team items first. Contributions in other owners’ documents and usage accounting can retain a technical reference. Handle external backups separately.",
            )}
          </p>
        )}
        {plan && <Impact plan={plan} />}
        {plan?.ticket && (
          <>
            <Field
              label={t(
                "E-Mail-Adresse des betroffenen Kontos zur Bestätigung",
                "Enter the affected account’s email to confirm",
              )}
              hint={account?.email}
            >
              <input
                type="email"
                autoComplete="off"
                value={email}
                onChange={(e) => fill(e.target.value)}
                required
              />
            </Field>
            <CheckBox
              label={t(
                "Ich habe die Auswirkungen geprüft und bestätige diese Aktion.",
                "I reviewed the impact and confirm this action.",
              )}
              value={confirm}
              onChange={accept}
            />
          </>
        )}
        <div className="formbuttons">
          {plan && (
            <button type="button" disabled={busy} onClick={reset}>
              {t("Zurück", "Back")}
            </button>
          )}
          <button
            type="submit"
            className={plan && !transfer ? "danger" : "primary"}
            disabled={
              !account ||
              busy ||
              (transfer && !target) ||
              (!!plan &&
                (!plan.ticket ||
                  !confirm ||
                  email.toLowerCase().trim() !== account?.email))
            }
          >
            {plan ? title : t("Auswirkungen prüfen", "Preview impact")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function OpenCodes({ close }: Close) {
  const [offset, move] = useState(0),
    [revision, refresh] = useState(0);
  const [data, show] = useState<Obj>(),
    [error, fail] = useState<Error>();
  const reload = () => refresh((n) => n + 1);
  useEffect(() => {
    // Keep active invitation metadata outside the shared page cache.
    const request = new AbortController();
    show(undefined);
    fail(undefined);
    void call<Obj>(
      "admin/tickets?offset=" + offset,
      "GET",
      undefined,
      request.signal,
    )
      .then((result) => {
        if (request.signal.aborted) return;
        if (offset > 0 && !result.items.length) move(Math.max(0, offset - 30));
        else show(result);
      })
      .catch((err) => {
        if (!request.signal.aborted) fail(err);
      });
    return () => request.abort();
  }, [offset, revision]);
  return (
    <Modal
      title={t("Offene Einmalcodes", "Pending one-time codes")}
      close={close}
      size="medium"
    >
      <div className="stack">
        <p>
          {t(
            "Hier kannst du noch gültige Einladungen und Wiederherstellungscodes widerrufen. Den Code selbst siehst du nur bei der Erstellung.",
            "Revoke unexpired invitations and recovery codes here. The code itself is only shown at creation.",
          )}
        </p>
        {data?.closed && (
          <p role="status">
            {t(
              "Die Registrierung ist geschlossen. Einladungen sind erst nach erneuter Freigabe und nur bis zum Ablauf nutzbar.",
              "Registration is closed. Invitations can only be used after reopening and before they expire.",
            )}
          </p>
        )}
        {error ? (
          <Issue error={error} retry={reload} />
        ) : !data ? (
          <Busy />
        ) : data.items.length === 0 ? (
          <p role="status">{t("Keine offenen Codes", "No pending codes")}</p>
        ) : (
          <div className="dataList">
            {data.items.map((row: Obj) => (
              <div className="entry" key={row.revision}>
                <div className="entryName grow">
                  <strong>{row.email}</strong>
                  <small>
                    {row.kind === "invite"
                      ? t("Einladung", "Invitation")
                      : t("Wiederherstellung", "Recovery")}{" "}
                    · {t("Gültig bis", "Expires")} {date(row.expires)}
                  </small>
                  {row.groups.length > 0 && (
                    <small>{row.groups.join(" · ")}</small>
                  )}
                </div>
                <Action
                  className="danger"
                  aria-label={t("Widerrufen", "Revoke") + " · " + row.email}
                  onRun={async () => {
                    if (
                      !confirm(
                        row.email +
                          " · " +
                          t(
                            "Einmalcode unwiderruflich sperren?",
                            "Permanently revoke this code?",
                          ),
                      )
                    )
                      return;
                    try {
                      await post("admin/tickets/" + row.kind + "/revoke", {
                        email: row.email,
                        revision: row.revision,
                      });
                      good(t("Code widerrufen", "Code revoked"));
                    } finally {
                      reload();
                    }
                  }}
                >
                  {t("Widerrufen", "Revoke")}
                </Action>
              </div>
            ))}
          </div>
        )}
        {data && (
          <div className="row wrap">
            <button onClick={reload}>{t("Aktualisieren", "Refresh")}</button>
            {(offset > 0 || data.more) && (
              <>
                <button disabled={!offset} onClick={() => move(offset - 30)}>
                  {t("Zurück", "Back")}
                </button>
                <button disabled={!data.more} onClick={() => move(offset + 30)}>
                  {t("Weiter", "Next")}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function Accounts({ data }: { data: Obj }) {
  const [mode, show] = useState("");
  const close = () => show("");
  return (
    <>
      <div className="formbar">
        <button onClick={() => show("codes")}>
          <TicketX />
          {t("Offene Einmalcodes", "Pending one-time codes")}
        </button>
        <button onClick={() => show("import")}>
          <FileUp />
          {t("CSV-Import", "CSV import")}
        </button>
        <Action
          onRun={async () => {
            if (
              !confirm(
                t(
                  "Namen, E-Mail-Adressen, Rollen, direkte Gruppen und Anmeldestatus als JSON herunterladen?",
                  "Download names, email addresses, roles, direct groups and sign-in status as JSON?",
                ),
              )
            )
              return;
            const result = await post(root + "export");
            saveText(JSON.stringify(result, null, 2), "chatbob-accounts.json");
          }}
        >
          <Download />
          {t("Konten exportieren", "Export accounts")}
        </Action>
        <button onClick={() => show("lifecycle")}>
          <ArrowRightLeft />
          {t("Übergabe und Löschung", "Transfer and deletion")}
        </button>
      </div>
      {mode === "import" && <Import close={close} />}
      {mode === "codes" && <OpenCodes close={close} />}
      {mode === "lifecycle" && <Lifecycle data={data} close={close} />}
    </>
  );
}

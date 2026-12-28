import { useState, type ReactNode } from "react";
import { ChevronRight, Download, RefreshCw, Search } from "lucide-react";
import {
  date,
  lang,
  post,
  readableState,
  saveText,
  size,
  t,
  useData,
  type Obj,
} from "./api";
import { Action, Busy, Field, Find, Icon, Issue, Modal } from "./ui";
import "./operations.css";

const dash = "—";
const fmt = (n: unknown, digits = 2) =>
  typeof n === "number"
    ? n.toLocaleString(lang, { maximumFractionDigits: digits })
    : dash;
const ms = (n: unknown) => (typeof n === "number" ? fmt(n) + " ms" : dash);
const bytes = (n: unknown) => (typeof n === "number" ? size(n) : dash);
const percent = (n: unknown) =>
  typeof n === "number" ? fmt(n * 100, 1) + " %" : dash;
const normal = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
function matches(query: string, ...values: (string | undefined)[]) {
  const text = normal(values.join(" "));
  return normal(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function SettingsSearch({
  tabs,
  change,
}: {
  tabs: Record<string, string>;
  change: (value: string) => void;
}) {
  const [open, show] = useState(false),
    [query, search] = useState("");
  const items: Record<string, string> = {
    status: t(
      "Dienststatus, CPU, RAM, Speicherplatz, Fehlerquote, Wartezeiten und Latenz",
      "Service health, CPU, memory, disk, error rates, wait and latency",
    ),
    users: t(
      "Einladung, Kontingent, Gruppe, Passwort, Anmeldung, CSV-Import, Export, Sperren, Übergabe und Löschung",
      "Invite, quota, group, password, login, CSV import, export, block, transfer and deletion",
    ),
    groups: t(
      "Rechte, Vererbung, Priorität, Standardmodell und Gruppenlimits",
      "Permissions, inheritance, priority, default model and group limits",
    ),
    connections: t(
      "Anbieter, Adresse, Protokoll, Schlüssel, Modell, Preise, Zeitlimit und Verbindungstest",
      "Provider, address, protocol, key, model, prices, timeout and connection test",
    ),
    services: t(
      "Suche, Wissen, Index, Embedding, Reranking, Sprache, STT, TTS, Bilder, Video und Audio",
      "Search, knowledge, index, embedding, reranking, speech, STT, TTS, images, video and audio",
    ),
    rules: t(
      "Name, Registrierung, interne Ziele, öffentliche Links, Code, Aufbewahrung und Papierkorb",
      "Name, registration, internal targets, public links, code, retention and trash",
    ),
    usage: t(
      "Kosten, Modellverbrauch, Kontingente, Zeitraum, Reservierungen und Token",
      "Costs, model usage, quotas, period, reservations and tokens",
    ),
    jobs: t(
      "Laufende, wartende und fehlgeschlagene Anfragen",
      "Running, waiting and failed requests",
    ),
    audit: t(
      "Supportcode, Sicherheitsereignisse, Aktionen und Diagnose",
      "Support code, security events, actions and diagnostics",
    ),
    backups: t(
      "Sicherung, Prüfungen, Wiederherstellung und Aktualisierung",
      "Backup, verification, restore and updates",
    ),
    sso: t(
      "Zentrale Anmeldung, Identitätsanbieter, OIDC und Verknüpfungen",
      "Single sign-on, identity provider, OIDC and links",
    ),
  };
  const entries = Object.entries(tabs).filter(([id, label]) =>
    matches(query, label, items[id]),
  );
  function choose(value: string) {
    show(false);
    change(value);
  }
  const title = t("Einstellungen suchen", "Search settings");
  return (
    <>
      <Icon
        label={title}
        onClick={() => {
          search("");
          show(true);
        }}
      >
        <Search />
      </Icon>
      {open && (
        <Modal title={title} close={() => show(false)} size="medium">
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (entries.length) choose(entries[0][0]);
            }}
          >
            <Find
              value={query}
              onChange={search}
              placeholder={t("Verwaltung durchsuchen", "Search administration")}
              autoFocus
            />
            <div className="choiceList scroll">
              {entries.map(([key, label]) => (
                <div className="entry" key={key}>
                  <button
                    className="grow"
                    type="button"
                    onClick={() => choose(key)}
                  >
                    <div className="entryName">
                      <strong>{label}</strong>
                      <small>{items[key]}</small>
                    </div>
                    <ChevronRight />
                  </button>
                </div>
              ))}
              {!entries.length && (
                <p role="status">
                  {t(
                    "Keine passende Einstellung gefunden.",
                    "No matching settings.",
                  )}
                </p>
              )}
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function Table({
  columns,
  children,
  empty,
}: {
  columns: string[];
  children: ReactNode;
  empty?: boolean;
}) {
  if (empty)
    return (
      <p className="caption">
        {t(
          "Keine Einträge für diese Auswahl.",
          "No records for this selection.",
        )}
      </p>
    );
  return (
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
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const meterLabels = (): Record<string, string> => ({
  concurrent: t("Gleichzeitig", "Concurrent"),
  messages: t("Nachrichten", "Messages"),
  input: t("Eingabetoken", "Input tokens"),
  output: t("Ausgabetoken", "Output tokens"),
  minutes: t("Sprachminuten", "Voice minutes"),
  images: t("Bilder", "Images"),
  fileMB: t("Einzeldatei · MiB", "Per file · MiB"),
  storageMB: t("Speicher · MiB", "Storage · MiB"),
  toolSeconds: t("Werkzeuge · Sekunden", "Tools · seconds"),
  cost: t("Kosten", "Cost"),
});

function MeterRows({ scope }: { scope: Obj }) {
  const { limits, used, reserved, total } = scope;
  const keys = Object.keys(meterLabels()).filter(
    (k) => k in total || k in limits || k === "messages" || k === "concurrent",
  );
  return (
    <section className="stack tight">
      <div className="formbar">
        <strong className="break">{scope.name}</strong>
        {scope.inherited && (
          <span className="tag">
            {t("Geerbtes Gruppenlimit", "Inherited group limit")}
          </span>
        )}
      </div>
      <small>
        {date(scope.since)} – {date(scope.until)} · {fmt(scope.hours)} h ·{" "}
        {t("Warnung ab", "Warn at")} {fmt(scope.warning)} %
      </small>
      <Table
        columns={[
          t("Bereich", "Metric"),
          t("Verbraucht", "Used"),
          t("Reserviert", "Reserved"),
          t("Limit", "Limit"),
          t("Frei", "Free"),
        ]}
      >
        {keys.map((key) => {
          const bound = limits[key],
            count = total[key] || 0,
            always = key === "fileMB",
            unknown = key === "cost" && total.unknownCost > 0;
          const active = typeof bound === "number",
            warn =
              active &&
              !always &&
              (bound === 0 || count >= (bound * scope.warning) / 100);
          return (
            <tr key={key}>
              <th scope="row">{meterLabels()[key]}</th>
              <td>
                {always || key === "concurrent" ? dash : fmt(used[key] || 0, 5)}
              </td>
              <td>
                {always || key === "storageMB"
                  ? dash
                  : fmt(reserved[key] || 0, 5)}
              </td>
              <td>{active ? fmt(bound, 5) : t("Offen", "Unset")}</td>
              <td>
                {always || !active || unknown ? (
                  dash
                ) : (
                  <span className={warn ? "tag warn" : ""}>
                    {fmt(Math.max(0, bound - count), 5)}
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      {total.unknownCost > 0 && (
        <small>
          {t(
            "Vorgänge mit unbekanntem Preis",
            "Operations without a known price",
          )}{" "}
          · {fmt(total.unknownCost)}
        </small>
      )}
    </section>
  );
}

export function QuotaView({
  kind,
  id,
  inline = false,
}: {
  kind: "account" | "group";
  id: string;
  inline?: boolean;
}) {
  const [open, toggle] = useState(!inline);
  const { data, error, refetch } = useData<Obj>(
    open && id ? "admin/consumption/" + kind + "/" + id : "",
    15000,
  );
  const content = !id ? null : error ? (
    <Issue error={error} retry={() => refetch()} />
  ) : !data ? (
    <Busy />
  ) : (
    <div className="stack">
      {data.scopes.map((s: Obj) => (
        <MeterRows key={s.id} scope={s} />
      ))}
      <small>
        {t(
          "Gespeicherte Werte in festen UTC-Fenstern. Die Uhrzeit wird lokal angezeigt. Gruppen teilen sich das Limit. Speicher und aktive Plätze gelten unabhängig vom Fenster.",
          "Saved values use fixed UTC windows. Times are displayed locally. Group members share limits. Storage and active slots apply across windows.",
        )}
      </small>
    </div>
  );
  return inline ? (
    <details className="expand" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        {t("Verbrauch und geltende Zeitfenster", "Usage and current windows")}
      </summary>
      {open && content}
    </details>
  ) : (
    content
  );
}

function Quotas({ data }: { data: Obj }) {
  const [kind, pick] = useState<"account" | "group">("account"),
    [value, select] = useState("");
  const choices: Obj[] = kind === "account" ? data.users : data.groups;
  const selected = choices.find((o) => o.id === value) || choices[0];
  return (
    <section className="stack">
      <h2>{t("Kontingente", "Quotas")}</h2>
      <div className="cols">
        <Field label={t("Geltungsbereich", "Scope")}>
          <select
            value={kind}
            onChange={(e) => {
              select("");
              pick(e.target.value === "group" ? "group" : "account");
            }}
          >
            <option value="account">{t("Konto", "Account")}</option>
            <option value="group">{t("Gruppe", "Group")}</option>
          </select>
        </Field>
        <Field label={t("Verbrauch anzeigen für", "Show usage for")}>
          <select
            value={selected?.id || ""}
            onChange={(e) => select(e.target.value)}
          >
            {choices.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.email ? " · " + o.email : ""}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {selected && <QuotaView id={selected.id} kind={kind} />}
    </section>
  );
}

function Statistics({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="opsStats">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
function Activity({ data, compact = false }: { data: Obj; compact?: boolean }) {
  const a = data.activity;
  return (
    <section className="stack tight">
      <h2>{t("Chat- und Medienaufträge", "Chat and media jobs")}</h2>
      <Statistics
        items={[
          [t("Laufen jetzt", "Running now"), fmt(a.running)],
          [t("Warten jetzt", "Waiting now"), fmt(a.waiting)],
          [t("Beendet", "Ended"), fmt(a.finished)],
          [t("Fehlgeschlagen", "Failed"), fmt(a.errors)],
          [t("Fehlerquote", "Failure rate"), percent(a.errorRate)],
          [t("Unterbrochen", "Interrupted"), fmt(a.counts.interrupted || 0)],
        ]}
      />
      {!compact && (
        <small>
          {t(
            "Die Fehlerquote bezieht sich auf beendete Aufträge im Zeitraum. Laufende und wartende Aufträge zählen auch über die Zeitgrenze hinweg.",
            "Failure rate covers jobs ended in the selected period. Active and waiting jobs span period boundaries.",
          )}
        </small>
      )}
      <small>
        {t("Laufende Aktionen", "Running actions")} · {fmt(a.actions)}　
        {t("Ausstehende Zustellungen", "Pending deliveries")} ·{" "}
        {fmt(a.deliveries)}
      </small>
    </section>
  );
}

function timingLabels(): Record<string, string> {
  return {
    queue: t("Vorlauf inkl. Recherche", "Wait including research"),
    providerFirst: t("Anbieter bis zum ersten Text", "Provider to first text"),
    first: t("Gesamt bis zum ersten Text", "Total to first text"),
    duration: t("Gesamtdauer", "End-to-end duration"),
  };
}
function labels(): Record<string, string> {
  return {
    stt: t("Spracherkennung", "Transcription"),
    tts: t("Sprachausgabe", "Speech synthesis"),
    embedding: t("Vektorsuche", "Embeddings"),
    rerank: t("Neusortierung", "Reranking"),
    search: t("Websuche", "Web search"),
    social: t("Soziale Suche", "Social search"),
    image: t("Bilder", "Images"),
    video: "Video",
    audio: "Audio",
  };
}
const serviceLabel = (key: string): string =>
  (
    ({
      disabled: t("Deaktiviert", "Disabled"),
      blocked: t("Durch Richtlinie gesperrt", "Blocked by policy"),
      configured: t("Konfiguriert", "Configured"),
      absent: t("Kein Socket", "No socket"),
      ok: t("Erreichbar", "Responding"),
      offline: t("Nicht erreichbar", "Offline"),
      busy: t("Zeitlimit, evtl. belegt", "Timed out, possibly busy"),
      unknown: t("Unbekannte Antwort", "Unknown response"),
    }) as Record<string, string>
  )[key] || dash;

function Systems({ data, names }: { data: Obj; names: Obj }) {
  const [probe, store] = useState<Obj>();
  const cp = data.components,
    memory = data.process;
  const configured = (value: boolean) =>
    value
      ? t("Konfiguriert", "Configured")
      : t("Nicht eingerichtet", "Not configured");
  return (
    <>
      <section className="stack tight">
        <h2>{t("Webanwendung und Speicher", "Application and storage")}</h2>
        <Statistics
          items={[
            [t("Datenträger frei", "Disk free"), bytes(data.free)],
            [t("Datenträger gesamt", "Disk capacity"), bytes(data.disk)],
            [t("SQLite mit WAL", "SQLite with WAL"), bytes(data.bytes)],
            [
              t("Dateiversionen", "File versions"),
              fmt(data.files.count) + " · " + bytes(data.files.bytes),
            ],
            [
              t("RAM des Prozesses", "Process resident memory"),
              bytes(memory.rss),
            ],
            [
              t("CPU-Zeit seit Start", "CPU time since start"),
              fmt(memory.cpuSeconds) + " s",
            ],
            [t("Prozesslaufzeit", "Uptime"), fmt(memory.aliveSeconds) + " s"],
            ...(memory.cpuLimit != null
              ? ([[t("CPU-Limit", "CPU limit"), fmt(memory.cpuLimit)]] as [
                  string,
                  string,
                ][])
              : []),
            ...(memory.memoryLimit != null
              ? ([
                  [
                    t("Container-RAM frei", "Container memory available"),
                    bytes(memory.memoryFree),
                  ],
                  [
                    t("Container-RAM gesamt", "Container memory limit"),
                    bytes(memory.memoryLimit),
                  ],
                ] as [string, string][])
              : []),
          ]}
        />
        <small>
          Python {data.python} · SQLite {data.sqlite} · {t("Schema", "Schema")}{" "}
          {data.schema}.{" "}
          {t(
            "Messung der Anwendung. Die Auslastung externer Modellserver ist unbekannt.",
            "Application metrics. External model server utilization is unknown.",
          )}
        </small>
      </section>
      <Activity data={data} />
      <section className="stack tight">
        <h2>{t("Antwortzeiten im Chat", "Chat response times")}</h2>
        <Table
          columns={[
            t("Zeitabschnitt", "Interval"),
            t("Messungen", "Samples"),
            t("Mittelwert", "Mean"),
            t("Maximum", "Maximum"),
          ]}
        >
          {Object.entries(timingLabels()).map(([k, label]) => (
            <tr key={k}>
              <th scope="row">{label}</th>
              <td>{fmt(data.timing[k].count)}</td>
              <td>{ms(data.timing[k].mean)}</td>
              <td>{ms(data.timing[k].max)}</td>
            </tr>
          ))}
        </Table>
      </section>
      <section className="stack tight">
        <div className="formbar">
          <h2>{t("Lokale Dienste", "Local services")}</h2>
          <Action onRun={async () => store(await post("admin/workers"))}>
            {t("Lokale Dienste prüfen", "Check local services")}
          </Action>
        </div>
        <small>
          {t(
            "Die Prüfung sendet nur ein kurzes Signal über den lokalen Socket. Sie startet weder Konvertierungen noch Programme.",
            "Checks send a short signal over the local socket. They do not start conversions or programs.",
          )}
        </small>
        {probe && (
          <small role="status">
            {t("Zuletzt geprüft", "Last checked")} · {date(probe.at)}
          </small>
        )}
        <Table
          columns={[
            t("Dienst", "Service"),
            t("Anbindung", "Connection"),
            t("Letzte Prüfung", "Last check"),
            t("Dauer", "Duration"),
          ]}
        >
          {["office", "code"].map((k) => (
            <tr key={k}>
              <th scope="row">
                {k === "office" ? "Office / OCR" : "Python / JavaScript"}
              </th>
              <td>
                {cp.workers[k]
                  ? t("Socket vorhanden", "Socket present")
                  : serviceLabel("absent")}
                {k === "code" && !cp.codeEnabled
                  ? " · " + serviceLabel("disabled")
                  : ""}
              </td>
              <td>{probe ? serviceLabel(probe.workers[k].state) : dash}</td>
              <td>{ms(probe?.workers[k].ms)}</td>
            </tr>
          ))}
        </Table>
      </section>
      <section className="stack tight">
        <h2>{t("Modellendpunkte", "Model endpoints")}</h2>
        <Table
          empty={!data.connections.length}
          columns={[
            t("Verbindung", "Connection"),
            t("Stand", "State"),
            t("Profile", "Profiles"),
            t("Letzte Probe", "Last probe"),
            t("Letzter erster Text", "Last time to first text"),
          ]}
        >
          {data.connections.map((item: Obj) => (
            <tr key={item.id}>
              <th scope="row">{names[item.id] || item.id.slice(0, 8)}</th>
              <td>{serviceLabel(item.status)}</td>
              <td>{item.profiles}</td>
              <td>
                {item.probe ? (
                  <>
                    {item.probe.action} ·{" "}
                    {item.probe.ok ? "OK" : t("Fehler", "Failed")} ·{" "}
                    {ms(item.probe.ms)}
                    <br />
                    <small>{date(item.probe.at)}</small>
                  </>
                ) : (
                  dash
                )}
              </td>
              <td>
                {item.lastFirst ? (
                  <>
                    {ms(item.lastFirst.ms)}
                    <br />
                    <small>{date(item.lastFirst.at)}</small>
                  </>
                ) : (
                  dash
                )}
              </td>
            </tr>
          ))}
        </Table>
        <small>
          {t(
            "Die Ansicht löst keine Anbieteranfragen aus. Die letzte manuelle Probe kann außerhalb des gewählten Zeitraums liegen. Ein Strich bedeutet, dass kein Messwert vorliegt.",
            "This view does not contact providers. The last manual probe may fall outside the selected period. A dash means no sample is available.",
          )}
        </small>
      </section>
      <section className="stack tight">
        <h2>{t("Optionale Komponenten", "Optional components")}</h2>
        <div className="rights">
          {Object.entries(labels()).map(([k, label]) => {
            const service = cp.services[k];
            return (
              <div key={k}>
                <span>{label}</span>
                <span>
                  {service
                    ? (names[service.connection] || dash) +
                      " · " +
                      serviceLabel(service.status)
                    : t("Keine sichtbare Zuweisung", "No visible assignment")}
                </span>
              </div>
            );
          })}
          <div>
            <span>OpenID Connect</span>
            <span>{configured(cp.oidc)}</span>
          </div>
          <div>
            <span>Browser-Push</span>
            <span>{configured(cp.push)}</span>
          </div>
          <div>
            <span>{t("E-Mail für Aufgaben", "Task email")}</span>
            <span>{configured(cp.email)}</span>
          </div>
          <div>
            <span>
              {t("Versionen mit Textankern", "Versions with text anchors")}
            </span>
            <span>{fmt(cp.anchors)}</span>
          </div>
          <div>
            <span>{t("Lokale Suchindizes", "Local indexes")}</span>
            <span>
              {fmt(cp.indexes.count)} · {bytes(cp.indexes.bytes)}
            </span>
          </div>
          <div>
            <span>{t("Aktive Werkzeuge", "Active tools")}</span>
            <span>{fmt(cp.toolCount)}</span>
          </div>
          <div>
            <span>{t("Aktive Zeitpläne", "Active schedules")}</span>
            <span>{fmt(cp.tasks)}</span>
          </div>
          <div>
            <span>{t("Öffentliche Textlinks", "Public text links")}</span>
            <span>{fmt(cp.links)}</span>
          </div>
        </div>
      </section>
    </>
  );
}

function cost(row: Obj) {
  return row.currency && typeof row.cost === "number"
    ? fmt(row.cost, 6) + " " + row.currency
    : t("Unbekannt", "Unknown");
}
function breakdown(data: Obj, id: string) {
  return (
    data.labels?.[id] ||
    (
      {
        "wasi-py": "Python",
        "wasi-js": "JavaScript",
        "task-push": "Browser-Push",
        "task-email": "E-Mail",
      } as Obj
    )[id] ||
    id?.slice(0, 8) ||
    t("Privat oder entfernt", "Private or removed")
  );
}

export default function Operations({
  tab,
  admin,
}: {
  tab: string;
  admin: Obj;
}) {
  const [hours, period] = useState(24),
    [query, search] = useState("");
  const support =
    tab === "audit" && /^[a-f0-9]{12}$/i.test(query.trim())
      ? "&code=" + query.trim()
      : "";
  const {
    data: d,
    error,
    refetch,
    isFetching,
  } = useData<Obj>("admin/health?hours=" + hours + support, 15000);
  if (!d)
    return error ? <Issue error={error} retry={() => refetch()} /> : <Busy />;
  const account = (id: string) =>
    admin.users.find((o: Obj) => o.id === id)?.name || id?.slice(0, 8) || dash;
  const model = (id: string) => breakdown(admin, id);
  const rows: Obj[] =
    tab === "status"
      ? []
      : d[tab].filter((r: Obj) =>
          matches(
            query,
            r.actor,
            r.owner,
            r.target,
            r.action,
            r.result,
            r.code,
            r.state,
            r.model,
            r.kind,
            r.id,
            model(r.model),
            account(r.owner || r.actor),
          ),
        );
  const totals: Obj[] = d.totals.filter((r: Obj) =>
    matches(query, r.model, model(r.model)),
  );
  const title = (
    {
      status: t("Betriebszustand", "System status"),
      jobs: t("Aufträge", "Jobs"),
      usage: t("Verbrauch", "Usage"),
      audit: "Audit",
    } as Obj
  )[tab];
  return (
    <div className="stack wide ops">
      <div className="formbar">
        <h2>{title}</h2>
        <div className="row wrap">
          <select
            value={hours}
            onChange={(e) => period(Number(e.target.value))}
            aria-label={t("Auswertungszeitraum", "Reporting period")}
          >
            <option value={1}>{t("Letzte Stunde", "Last hour")}</option>
            <option value={24}>
              {t("Letzte 24 Stunden", "Last 24 hours")}
            </option>
            <option value={168}>{t("Letzte 7 Tage", "Last 7 days")}</option>
            <option value={720}>{t("Letzte 30 Tage", "Last 30 days")}</option>
          </select>
          <Icon
            disabled={isFetching}
            label={t("Aktualisieren", "Refresh")}
            onClick={() => void refetch()}
          >
            <RefreshCw />
          </Icon>
          <button
            onClick={() =>
              saveText(JSON.stringify(d, null, 2), "chatbob-diagnostics.json")
            }
          >
            <Download />
            {t("Diagnose", "Diagnostics")}
          </button>
        </div>
      </div>
      <small>
        {date(d.since)} – {date(d.at)} ·{" "}
        {t("Aktualisierung alle 15 Sekunden", "Refreshes every 15 seconds")}
      </small>
      {error && <Issue error={error} retry={() => refetch()} />}
      {tab === "status" ? (
        <Systems data={d} names={admin.labels || {}} />
      ) : (
        <>
          {tab === "jobs" && <Activity data={d} compact />}
          {tab === "usage" && <Quotas data={admin} />}
          <Find
            value={query}
            onChange={search}
            placeholder={
              tab === "audit"
                ? t(
                    "Aktion, Konto oder Supportcode",
                    "Action, account or support code",
                  )
                : t("Konto, Modell oder Kennung", "Account, model or ID")
            }
          />
          {tab === "usage" && (
            <section className="stack tight">
              <h2>
                {t(
                  "Verbrauch nach Modell und Währung",
                  "Usage by model and currency",
                )}
              </h2>
              <Table
                empty={!totals.length}
                columns={[
                  t("Modell oder Dienst", "Model or service"),
                  t("Vorgänge", "Operations"),
                  t("Gemessen", "Measured"),
                  t("Eingabe", "Input"),
                  t("Ausgabe", "Output"),
                  t("Kosten", "Cost"),
                  t("Ohne Preis", "Unpriced"),
                ]}
              >
                {totals.map((r, i) => (
                  <tr key={i}>
                    <th scope="row">{model(r.model)}</th>
                    <td>{fmt(r.count)}</td>
                    <td>{fmt(r.measured || 0)}</td>
                    <td>{fmt(r.input)}</td>
                    <td>{fmt(r.output)}</td>
                    <td>{cost(r)}</td>
                    <td>{fmt(r.unpriced || 0)}</td>
                  </tr>
                ))}
              </Table>
              <small>
                {t(
                  "Die Summen berücksichtigen die abgeschlossenen Buchungen des gesamten Zeitraums. Kosten decken nur bekannte Preise mit erfasster Währung ab. Die Kontingente oben haben eigene Zeitfenster.",
                  "Totals include all settled entries in the period. Costs include known prices with recorded currencies. Quotas above have separate accounting windows.",
                )}
              </small>
            </section>
          )}
          <section className="stack tight">
            <h2>
              {tab === "audit"
                ? t("Sicherheitsereignisse", "Security events")
                : tab === "jobs"
                  ? t("Auftragsverlauf", "Job history")
                  : t("Einzelbuchungen", "Usage entries")}
            </h2>
            <small>
              {t("Angezeigte Einträge", "Entries shown")} · {rows.length} ·{" "}
              {t("höchstens", "limit")}{" "}
              {tab === "audit" ? 250 : tab === "jobs" ? 100 : 300}
            </small>
            {tab === "audit" ? (
              <Table
                empty={!rows.length}
                columns={[
                  t("Zeit", "Time"),
                  t("Akteur", "Actor"),
                  t("Aktion", "Action"),
                  t("Ziel", "Target"),
                  t("Ergebnis", "Result"),
                  t("Supportcode", "Support code"),
                ]}
              >
                {rows.map((r) => (
                  <tr key={r.n}>
                    <td>{date(r.at)}</td>
                    <td>{account(r.actor)}</td>
                    <td>{r.action}</td>
                    <td>{r.target?.slice(0, 8) || dash}</td>
                    <td>{r.result || dash}</td>
                    <td>{r.code || dash}</td>
                  </tr>
                ))}
              </Table>
            ) : tab === "jobs" ? (
              <Table
                empty={!rows.length}
                columns={[
                  t("Beginn", "Started"),
                  t("Konto", "Account"),
                  t("Typ", "Type"),
                  t("Modell", "Model"),
                  "Status",
                  t("Dauer", "Duration"),
                ]}
              >
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{date(r.created)}</td>
                    <td>{account(r.owner)}</td>
                    <td>{r.kind}</td>
                    <td>{model(r.model)}</td>
                    <td>{readableState(r.state)}</td>
                    <td>{ms(r.elapsed)}</td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Table
                empty={!rows.length}
                columns={[
                  t("Zeit", "Time"),
                  t("Konto", "Account"),
                  t("Modell", "Model"),
                  t("Eingabe / Ausgabe", "Input / output"),
                  t("Herkunft", "Source"),
                  t("Dauer", "Duration"),
                  t("Kosten", "Cost"),
                ]}
              >
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{date(r.at)}</td>
                    <td>{account(r.owner)}</td>
                    <td>{model(r.model)}</td>
                    <td>
                      {fmt(r.counters.input)} / {fmt(r.counters.output)}
                    </td>
                    <td>
                      {r.reserved
                        ? t("Reserviert", "Reserved")
                        : r.measured
                          ? t("Gemessen", "Measured")
                          : t("Geschätzt", "Estimated")}
                    </td>
                    <td>{ms(r.duration)}</td>
                    <td>{cost({ ...r.counters, currency: r.currency })}</td>
                  </tr>
                ))}
              </Table>
            )}
          </section>
        </>
      )}
    </div>
  );
}

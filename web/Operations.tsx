import { useState, type ReactNode } from "react";
import { Download, RefreshCw } from "lucide-react";
import {
  date,
  region,
  post,
  readableState,
  saveText,
  t,
  useData,
  type Obj,
} from "./api";
import { Action, Busy, Field, Find, Icon, Issue } from "./ui";
import { costUnit, QuotaCosts, splitCurrency } from "./QuotaCost";
import "./operations.css";

const dash = "—";
const fmt = (n: unknown, digits = 2) =>
  typeof n === "number"
    ? n.toLocaleString(region, { maximumFractionDigits: digits })
    : dash;
const ms = (n: unknown) => (typeof n === "number" ? fmt(n) + " ms" : dash);
const bytes = (n: unknown) => {
  if (typeof n !== "number") return dash;
  if (n >= 1024 ** 4) return fmt(n / 1024 ** 4) + " TiB";
  if (n >= 1024 ** 3) return fmt(n / 1024 ** 3) + " GiB";
  if (n >= 1024 ** 2) return fmt(n / 1024 ** 2) + " MiB";
  if (n >= 1024) return fmt(n / 1024) + " KiB";
  return fmt(n) + " B";
};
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
    (k) =>
      !(k === "cost" && splitCurrency(scope)) &&
      (k in total || k in limits || k === "messages" || k === "concurrent"),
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
          const display = (n: number) =>
            key === "cost"
              ? n.toLocaleString(region, { maximumSignificantDigits: 9 })
              : fmt(n, 5);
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
              <th scope="row">
                {meterLabels()[key]}
                {key === "cost" && costUnit(scope)}
              </th>
              <td>
                {always || key === "concurrent"
                  ? dash
                  : display(used[key] || 0)}
              </td>
              <td>
                {always || key === "storageMB"
                  ? dash
                  : display(reserved[key] || 0)}
              </td>
              <td>{active ? display(bound) : t("Offen", "Unset")}</td>
              <td>
                {always || !active || unknown ? (
                  dash
                ) : (
                  <span className={warn ? "tag warn" : ""}>
                    {display(Math.max(0, bound - count))}
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      <QuotaCosts scope={scope} />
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

function QueueStats({ data, names }: { data: Obj; names: Obj }) {
  const q = data.outbound;
  return (
    <section className="stack tight">
      <h2>
        {t("Warteschlange für ausgehende Anfragen", "Outbound request queue")}
      </h2>
      <Statistics
        items={[
          [t("Aktive Anfragen", "Active requests"), fmt(q.active)],
          [t("Warten jetzt", "Waiting now"), fmt(q.waiting)],
          [
            t("Längste aktuelle Wartezeit", "Longest current wait"),
            ms(q.oldestMs),
          ],
          [t("Zugelassen", "Admitted"), fmt(q.wait.count)],
          [t("Wartezeit · Median", "Wait · median"), ms(q.wait.p50)],
          [t("Wartezeit · P95", "Wait · P95"), ms(q.wait.p95)],
          [t("Wartefrist abgelaufen", "Queue timed out"), fmt(q.timeouts)],
          [t("Warten abgebrochen", "Wait cancelled"), fmt(q.cancelled)],
        ]}
      />
      <small>
        {t(
          "Gemessen ab Einreihung bis zur Freigabe am selben Zielhost. Abbrüche und Fristüberschreitungen werden getrennt gezählt. Der Messverlauf beginnt bei jedem Prozessstart neu.",
          "Measured from queue entry until admission for the same destination host. Timeouts and cancellations are counted separately. Sampling resets when the process restarts.",
        )}
        {q.limited &&
          " " +
            t(
              "Auswahl auf die jüngsten Einträge begrenzt",
              "Limited to the most recent entries",
            ) +
            " (" +
            fmt(q.limit) +
            ")."}
      </small>
      <h3>{t("Auftragsplätze je Verbindung", "Job slots per connection")}</h3>
      <Table
        empty={!data.capacity.length}
        columns={[
          t("Verbindung", "Connection"),
          t("Limit", "Limit"),
          t("Reserviert", "Reserved"),
          t("Davon wartend", "Waiting"),
          t("Längste Wartezeit", "Longest wait"),
          t("Frei", "Free"),
        ]}
      >
        {data.capacity.map((x: Obj) => (
          <tr key={x.id}>
            <th scope="row">{names[x.id] || dash}</th>
            <td>{x.limit == null ? t("Offen", "Unset") : fmt(x.limit)}</td>
            <td>{fmt(x.reserved)}</td>
            <td>{fmt(x.waiting)}</td>
            <td>{ms(x.oldestMs)}</td>
            <td>{fmt(x.free)}</td>
          </tr>
        ))}
      </Table>
      <small>
        {t(
          "Freie Plätze beziehen sich auf das lokale Verbindungslimit. Laufende und wartende Aufträge belegen Plätze. Weitere Limits pro Konto, Gruppe, Modell und Zielhost können den Start verzögern.",
          "Free slots reflect local connection limits. Running and waiting jobs both reserve slots. Account, group, model and destination host limits may further delay a start.",
        )}
      </small>
    </section>
  );
}

function Systems({ data, names }: { data: Obj; names: Obj }) {
  const [probe, store] = useState<Obj>();
  const readings =
    probe && probe.at > (data.workers?.office?.at || 0)
      ? probe.workers
      : data.workers;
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
            ...(memory.rssPeak != null
              ? ([
                  [
                    t("RAM-Spitze", "Peak resident memory"),
                    bytes(memory.rssPeak),
                  ],
                ] as [string, string][])
              : []),
            ...(memory.cpuPercent != null
              ? ([
                  [
                    t("Prozess-CPU", "Process CPU") +
                      " · " +
                      fmt(memory.sampleSeconds) +
                      " s",
                    fmt(memory.cpuPercent) + " %",
                  ],
                ] as [string, string][])
              : []),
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
            ...(memory.memoryPeak != null
              ? ([
                  [
                    t("Container-RAM-Spitze", "Peak container memory"),
                    bytes(memory.memoryPeak),
                  ],
                ] as [string, string][])
              : []),
          ]}
        />
        <small>
          Python {data.python} · SQLite {data.sqlite} · {t("Schema", "Schema")}{" "}
          {data.schema}.{" "}
          {t(
            "Die Prozess-CPU zeigt die mittlere Auslastung im angegebenen Messintervall. 100 % entsprechen einem ausgelasteten logischen Kern. Modellserver werden separat betrieben und hier nicht gemessen.",
            "Process CPU is averaged over the indicated interval. 100% equals one busy logical core. Model servers run separately and are not measured here.",
          )}
        </small>
      </section>
      <Activity data={data} />
      <QueueStats data={data} names={names} />
      <section className="stack tight">
        <h2>{t("Antwortzeiten im Chat", "Chat response times")}</h2>
        <Table
          columns={[
            t("Zeitabschnitt", "Interval"),
            t("Messungen", "Samples"),
            t("Mittelwert", "Mean"),
            t("Median", "Median"),
            "P95",
            t("Maximum", "Maximum"),
          ]}
        >
          {Object.entries(timingLabels()).map(([k, label]) => (
            <tr key={k}>
              <th scope="row">{label}</th>
              <td>{fmt(data.timing[k].count)}</td>
              <td>{ms(data.timing[k].mean)}</td>
              <td>{ms(data.percentiles[k].p50)}</td>
              <td>{ms(data.percentiles[k].p95)}</td>
              <td>{ms(data.timing[k].max)}</td>
            </tr>
          ))}
        </Table>
        <small>
          {t(
            "95 % der gemessenen Zeiten liegen höchstens beim P95-Wert. Median und P95 verwenden je Zeitabschnitt bis zu 4.096 aktuelle Messungen im Zeitraum.",
            "95% of observed times are at or below P95. Median and P95 use the latest 4,096 samples per interval within the period.",
          )}
        </small>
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
        {readings?.office?.at && (
          <small role="status">
            {t("Zuletzt geprüft", "Last checked")} · {date(readings.office.at)}
          </small>
        )}
        <Table
          columns={[
            t("Dienst", "Service"),
            t("Anbindung", "Connection"),
            t("Letzte Prüfung", "Last check"),
            t("Beobachtet seit", "Observed since"),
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
              <td>{readings?.[k] ? serviceLabel(readings[k].state) : dash}</td>
              <td>{readings?.[k]?.since ? date(readings[k].since) : dash}</td>
              <td>{ms(readings?.[k]?.ms)}</td>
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
                    : k === "search" && cp.builtinSearch
                      ? t("Integrierte Websuche", "Built-in web search")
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
            <span>{t("Browser-Push", "Browser push")}</span>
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
        "task-push": t("Browser-Push", "Browser push"),
        "task-email": t("E-Mail", "Email"),
      } as Obj
    )[id] ||
    id?.slice(0, 8) ||
    t("Privat oder entfernt", "Private or removed")
  );
}

function Incident({ item }: { item: Obj }) {
  if (item.state !== "found")
    return (
      <p role="status">
        {item.state === "ambiguous"
          ? t(
              "Mehrere Ereignisse mit diesem Supportcode. Bitte den Zeitpunkt abgleichen.",
              "Multiple events match this support code. Check the timestamp.",
            )
          : t(
              "Kein passendes Ereignis im aufbewahrten Audit. Bitte Code und Aufbewahrungsfrist prüfen.",
              "No matching event in retained audit records. Check the code and retention period.",
            )}
      </p>
    );
  const causes: Record<string, string> = {
    authentication: t(
      "Anbieteranmeldung fehlgeschlagen. Den Schlüssel der betroffenen Verbindung und den Anmeldeheader prüfen.",
      "Provider authentication failed. Check this connection’s key and authentication header.",
    ),
    permission: t(
      "Zugriff vom Anbieter abgelehnt. Prüfen, ob der Schlüssel für diese Route und Modell-ID gilt.",
      "Provider denied access. Check whether the key permits this route and model ID.",
    ),
    rate: t(
      "Kapazitätsgrenze beim Anbieter. Bis zur Freigabe warten und dann einmal erneut prüfen.",
      "Provider rate limit reached. Wait for capacity before retrying once.",
    ),
    timeout: t(
      "Zeitüberschreitung. Wartezeiten und Antwortzeiten für diesen Zeitraum vergleichen. Anschließend die Fristen der Verbindung prüfen.",
      "Timeout. Compare queue waits and response times in the relevant period, then check connection deadlines.",
    ),
    gateway: t(
      "Fehler beim Anbieterzugriff. Zieladresse, Zertifikat und letzte Verbindungsprobe prüfen.",
      "Gateway failure. Check the destination, certificate and most recent connection probe.",
    ),
    unavailable: t(
      "Dienst nicht verfügbar. Zustand der lokalen Dienste und der zugewiesenen Verbindung prüfen.",
      "Service unavailable. Check local services and the assigned connection.",
    ),
    storage: t(
      "Speicherzugriff fehlgeschlagen. Freien Platz und Schreibrechte des Datenverzeichnisses prüfen.",
      "Storage access failed. Check free space and data directory permissions.",
    ),
    database: t(
      "Datenbankfehler. Freien Platz, parallele Zugriffe und Sicherungsstand prüfen.",
      "Database failure. Check disk space, concurrent access and backup status.",
    ),
    unreachable: t(
      "Verbindung unterbrochen. Erreichbarkeit und letzte Probe prüfen.",
      "Connection interrupted. Check availability and the latest probe.",
    ),
    other: t(
      "Fehler ohne eindeutige Kategorie. Den Zeitpunkt mit anderen Störungen und lokalen Protokollen abgleichen.",
      "Unclassified failure. Compare the time with other incidents and local logs.",
    ),
  };
  const source: Record<string, string> = {
    probe: t("Anbieterprobe", "Provider check"),
    job: t("Auftrag", "Job"),
    request: t("Anfrage", "Request"),
    file: t("Datei", "File"),
    other: t("Ereignis", "Event"),
  };
  return (
    <section className="opsIncident stack tight" role="status">
      <strong>
        {source[item.source]} · {date(item.at)}
      </strong>
      <span>{causes[item.category]}</span>
      <small>
        {t(
          "Die Codesuche umfasst alle aufbewahrten Ereignisse. Kennzahlen folgen dem gewählten Zeitraum.",
          "Code lookup covers all retained events. Metrics follow the selected period.",
        )}
      </small>
    </section>
  );
}

function Tracked({
  row,
  metric,
}: {
  row: Obj;
  metric: "Input" | "Output" | "Cost";
}) {
  const amount = metric === "Cost" ? cost(row) : fmt(row[metric.toLowerCase()]);
  const measured = row["measured" + metric],
    estimated = row["estimated" + metric];
  return (
    <td>
      {amount}
      {(typeof measured === "number" || typeof estimated === "number") && (
        <small className="opsParts">
          <span title={t("Gemessen", "Measured")}>{fmt(measured ?? 0, 6)}</span>{" "}
          /{" "}
          <span title={t("Geschätzt", "Estimated")}>
            {fmt(estimated ?? 0, 6)}
          </span>
        </small>
      )}
    </td>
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
    [by, groupBy] = useState("model"),
    [query, search] = useState("");
  const code =
    tab === "audit"
      ? query
          .trim()
          .match(/(?:^|·\s*)([a-f0-9]{12})$/i)?.[1]
          ?.toLowerCase() || ""
      : "";
  const support = code ? "&code=" + code : "";
  const grouping = tab === "usage" && by !== "model" ? "&by=" + by : "";
  const {
    data: d,
    error,
    refetch,
    isFetching,
  } = useData<Obj>("admin/health?hours=" + hours + support + grouping, 15000);
  if (!d || error)
    return error ? <Issue error={error} retry={() => refetch()} /> : <Busy />;
  const account = (id: string) =>
    admin.users.find((o: Obj) => o.id === id)?.name || id?.slice(0, 8) || dash;
  const model = (id: string) => breakdown(admin, id);
  const rows: Obj[] =
    tab === "status"
      ? []
      : d[tab].filter((r: Obj) =>
          matches(
            code || query,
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
  const dimensions: Record<string, string> = {
    model: t("Modell oder Dienst", "Model or service"),
    account: t("Konto", "Account"),
    group: t("Gruppe", "Group"),
    connection: t("Verbindung", "Connection"),
    day: t("Tag (UTC)", "Day (UTC)"),
  };
  const groupName = (key: string) => {
    if (!key) return t("Ohne sichtbare Zuordnung", "No visible assignment");
    if (by === "account") {
      const owner = admin.users.find((o: Obj) => o.id === key);
      return owner
        ? [owner.name, owner.email].filter(Boolean).join(" · ")
        : dash;
    }
    if (by === "group")
      return admin.groups.find((g: Obj) => g.id === key)?.name || dash;
    return by === "day" ? key : model(key);
  };
  const totals: Obj[] = d.totals.filter((r: Obj) =>
    matches(query, r.key, groupName(r.key), r.currency),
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
          <Action
            onRun={async () => {
              const report = await post("admin/diagnostics", { hours, code });
              saveText(
                JSON.stringify(report, null, 2),
                "chatbob-diagnostics.json",
              );
            }}
          >
            <Download />
            {t("Diagnose", "Diagnostics")}
          </Action>
        </div>
      </div>
      <small>
        {date(d.since)} – {date(d.at)} ·{" "}
        {t("Aktualisierung alle 15 Sekunden", "Refreshes every 15 seconds")}
      </small>
      <small>
        {t(
          "Der Diagnoseexport enthält aggregierte Messwerte und ggf. den Fehlerzeitpunkt mit Kategorie. Konten, Kennungen, Supportcodes und Inhalte bleiben aus der Datei ausgeschlossen.",
          "The diagnostic export includes aggregate metrics and, if selected, the incident time and category. It excludes accounts, identifiers, support codes and content.",
        )}
      </small>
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
          {code && d.incident && <Incident item={d.incident} />}
          {tab === "usage" && (
            <section className="stack tight">
              <div className="formbar">
                <h2>
                  {by === "model"
                    ? t(
                        "Verbrauch nach Modell und Währung",
                        "Usage by model and currency",
                      )
                    : t("Verbrauch je Währung", "Usage per currency")}
                </h2>
                <Field label={t("Zusammenfassen nach", "Group by")}>
                  <select value={by} onChange={(e) => groupBy(e.target.value)}>
                    {Object.entries(dimensions).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {by === "group" && (
                <small>
                  {t(
                    "Eine Buchung zählt für jede zugehörige Gruppe zum Zeitpunkt des Auftrags. Gruppensummen können sich überschneiden.",
                    "Each entry counts for every group recorded at job time. Group totals may overlap.",
                  )}
                </small>
              )}
              <small>
                {t(
                  "Bei Token und Kosten steht unter der Summe jeweils der gemessene / geschätzte Anteil.",
                  "Token and cost totals show the measured / estimated split underneath.",
                )}
              </small>
              <Table
                empty={!totals.length}
                columns={[
                  dimensions[by],
                  t("Vorgänge", "Operations"),
                  t("Gemessen", "Measured"),
                  t("Eingabe", "Input"),
                  t("Ausgabe", "Output"),
                  t("Kosten", "Cost"),
                  t("Ohne Preis", "Unpriced"),
                  t("Bilder", "Images"),
                  t("Sprachminuten", "Voice minutes"),
                  t("Werkzeuge · Sekunden", "Tools · seconds"),
                ]}
              >
                {totals.map((r, i) => (
                  <tr key={i}>
                    <th scope="row">{groupName(r.key)}</th>
                    <td>{fmt(r.count)}</td>
                    <td>{fmt(r.measured || 0)}</td>
                    <Tracked row={r} metric="Input" />
                    <Tracked row={r} metric="Output" />
                    <Tracked row={r} metric="Cost" />
                    <td>{fmt(r.unpriced || 0)}</td>
                    <td>{fmt(r.images)}</td>
                    <td>{fmt(r.minutes)}</td>
                    <td>{fmt(r.toolSeconds)}</td>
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

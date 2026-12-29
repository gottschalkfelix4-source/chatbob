import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  Eye,
  FlaskConical,
  History,
  KeyRound,
  Pencil,
  Play,
  Plug,
  Plus,
  Power,
  Square,
  Unplug,
  Wrench,
} from "lucide-react";
import {
  type Obj,
  useData,
  t,
  post,
  put,
  call,
  del,
  good,
  run,
  fail,
  invalidate,
  date,
} from "./api";
import { useHub } from "./state";
import {
  Action,
  Busy,
  CheckBox,
  Drop,
  Empty,
  Field,
  Find,
  Issue,
  Modal,
  Tabs,
} from "./ui";
import "./tools.css";
import { AccessList, SavedResult } from "./ToolsAccess";

function kinds(): Obj {
  return {
    api: "API",
    files: t("Dateiablage", "File storage"),
    knowledge: t("Wissen", "Knowledge"),
    calendar: t("Kalender", "Calendar"),
    email: t("E-Mail", "Email"),
    repository: t("Quellcode", "Code repository"),
  };
}
function risks(): Obj {
  return {
    read: t("Lesen", "Read"),
    draft: t("Entwurf anlegen", "Create draft"),
    write: t("Extern schreiben", "External write"),
  };
}
function states(): Obj {
  return {
    pending: t("Wartet auf Freigabe", "Awaiting approval"),
    approved: t("Bestätigt", "Approved"),
    running: t("Läuft", "Running"),
    done: t("Erfolgreich", "Completed"),
    unknown: t(
      "Ergebnis unklar. Nicht erneut senden.",
      "Outcome unknown. Do not retry.",
    ),
    rejected: t("Abgelehnt", "Rejected"),
    failed: t("Fehlgeschlagen", "Failed"),
    cancelled: t("Abgebrochen", "Cancelled"),
  };
}
const pretty = (x: unknown) => JSON.stringify(x, null, 2);
const refresh = () =>
  invalidate("tools", "tool-actions", "tool-rules", "tool-access");
function parse(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    throw Error(
      t("Ungültiges JSON. Eingabe prüfen.", "Invalid JSON. Check your input."),
    );
  }
}
function Editor({ tool, close }: { tool?: Obj; close: () => void }) {
  const h = useHub();
  const co = useData<Obj>("connections"),
    admin = useData<Obj>("admin/state");
  const options = (co.data?.items || []).filter((x: Obj) => !x.meta.personal);
  const [d, set] = useState<Obj>({
    name: "",
    description: "",
    connection: "",
    protocol: "openapi",
    method: "GET",
    path: "",
    operation: "",
    source: "api",
    risk: "read",
    auth: "personal",
    timeout: 15,
    maxKB: 64,
    price: null,
    currency: "EUR",
    active: true,
    groups: [],
    users: [],
    rights: [],
    consequence: "",
    recipient: "",
    ...tool,
  });
  const [input, request] = useState(
    pretty(
      d.input || {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    ),
  );
  const [output, response] = useState(pretty(d.output || { type: "object" }));
  const [spec, text] = useState(""),
    [ops, found] = useState<Obj[]>([]);
  const selected = options.find((c: Obj) => c.id === d.connection);
  const f = (k: string, v: any) => set((old) => ({ ...old, [k]: v }));
  function list(k: string, values: Obj[]) {
    return (
      <div className="matrix">
        {values.map((item) => (
          <CheckBox
            key={item.id}
            label={item.name}
            value={d[k].includes(item.id)}
            onChange={(v) =>
              f(
                k,
                v
                  ? [...d[k], item.id]
                  : d[k].filter((x: string) => x !== item.id),
              )
            }
          />
        ))}
      </div>
    );
  }
  function choose(o: Obj) {
    set({
      ...d,
      operation: o.operation,
      method: o.method,
      path: o.path,
      name: d.name || o.name,
      description: d.description || o.description,
      risk: o.risk,
    });
    request(pretty(o.input));
    response(pretty(o.output));
    found([]);
  }
  async function discover() {
    if (
      d.protocol === "mcp" &&
      !confirm(
        t(
          "Werkzeugliste ohne Aufruf einer Funktion abrufen von ",
          "Discover tools without running one at ",
        ) +
          selected.meta.url +
          "?",
      )
    )
      return;
    found(
      await post("tools/discover", {
        protocol: d.protocol,
        connection: d.connection,
        rev: selected.rev,
        chat: h.cid,
        project: h.project?.id,
        local: h.local,
        document: d.protocol === "openapi" ? parse(spec) : undefined,
        auth: d.auth,
        tool: tool?.id,
      }),
    );
  }
  return (
    <Modal
      title={
        tool
          ? t("Werkzeug bearbeiten", "Edit tool")
          : t("Neues Werkzeug", "New tool")
      }
      close={close}
      size="medium"
    >
      <form
        className="stack toolsForm"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            if (!selected) return;
            if (
              tool &&
              !confirm(
                t(
                  "Neue Version speichern und bisherige Zugänge, Regeln und Aufrufergebnisse für alle Konten löschen?",
                  "Save a new version and clear credentials, rules and call results for all accounts?",
                ),
              )
            )
              return;
            await put("tools/" + (tool?.id || "new"), {
              ...d,
              connectionRev: selected.rev,
              input: parse(input),
              output: parse(output),
            });
            await refresh();
            close();
          });
        }}
      >
        <div className="cols">
          <Field label={t("Verbindung", "Connection")}>
            <select
              required
              value={d.connection}
              onChange={(e) => {
                f("connection", e.target.value);
                found([]);
              }}
            >
              <option value="">–</option>
              {options.map((co: Obj) => (
                <option key={co.id} value={co.id}>
                  {co.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("Protokoll", "Protocol")}>
            <select
              value={d.protocol}
              onChange={(e) => {
                f("protocol", e.target.value);
                found([]);
              }}
            >
              <option value="openapi">OpenAPI · JSON</option>
              <option value="mcp">MCP · HTTP</option>
            </select>
          </Field>
          <Field label={t("Datenquelle", "Source")}>
            <select
              value={d.source}
              onChange={(e) => {
                f("source", e.target.value);
                if (e.target.value !== "api") f("auth", "personal");
              }}
            >
              {Object.entries(kinds()).map(([x, s]) => (
                <option key={x} value={x}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("Anmeldung", "Authentication")}>
            <select value={d.auth} onChange={(e) => f("auth", e.target.value)}>
              <option value="personal">
                {t("Eigenes Konto", "Personal credentials")}
              </option>
              {d.source === "api" && (
                <option value="service">
                  {t("Dienstkonto", "Service account")}
                </option>
              )}
            </select>
          </Field>
        </div>
        {selected ? (
          <code className="route">{selected.meta.url}</code>
        ) : (
          <p className="caption">
            {t(
              "Richte zuerst eine separate Verbindung in der Verwaltung ein.",
              "First configure a separate connection under Administration.",
            )}
          </p>
        )}
        <details className="expand">
          <summary>
            {d.protocol === "mcp"
              ? t("MCP-Werkzeuge abrufen", "Discover MCP tools")
              : t("Aus OpenAPI übernehmen", "Import OpenAPI")}
          </summary>
          {d.protocol === "openapi" && (
            <Field
              label="OpenAPI 3.x JSON"
              hint={t(
                "Der Import liest keine externen Verweise und ändert das Ziel nicht.",
                "Import does not load external references or override the target.",
              )}
            >
              <textarea
                value={spec}
                className="toolCode"
                onChange={(e) => text(e.target.value)}
                spellCheck={false}
              />
            </Field>
          )}
          <Action
            disabled={!selected || (d.protocol === "openapi" && !spec)}
            onRun={discover}
          >
            {t("Funktionen laden", "Load functions")}
          </Action>
          {ops.map((o, i) => (
            <div className="entry" key={i}>
              <button type="button" className="grow" onClick={() => choose(o)}>
                <span className="entryName">
                  <strong>{o.name}</strong>
                  <small>
                    {o.method} {o.path || o.operation}
                  </small>
                </span>
                <ChevronRight />
              </button>
            </div>
          ))}
        </details>
        <Field label="Name">
          <input
            value={d.name}
            required
            onChange={(e) => f("name", e.target.value)}
          />
        </Field>
        <Field label={t("Beschreibung", "Description")}>
          <input
            value={d.description}
            required
            onChange={(e) => f("description", e.target.value)}
          />
        </Field>
        {d.protocol === "openapi" ? (
          <div className="cols">
            <Field label={t("HTTP-Methode", "HTTP method")}>
              <select
                value={d.method}
                onChange={(e) => {
                  f("method", e.target.value);
                  if (e.target.value !== "GET") f("risk", "write");
                }}
              >
                {["GET", "POST", "PUT", "PATCH", "DELETE"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </Field>
            <Field label={t("Relativer Pfad", "Relative path")}>
              <input
                value={d.path}
                placeholder="/search"
                onChange={(e) => f("path", e.target.value)}
              />
            </Field>
          </div>
        ) : (
          <Field label={t("Name am MCP-Server", "MCP tool name")}>
            <input
              required
              value={d.operation}
              onChange={(e) => f("operation", e.target.value)}
            />
          </Field>
        )}
        <div className="cols">
          <Field label={t("Eingabeschema", "Input schema")}>
            <textarea
              className="toolCode"
              spellCheck={false}
              required
              value={input}
              onChange={(e) => request(e.target.value)}
            />
          </Field>
          <Field label={t("Ausgabeschema", "Output schema")}>
            <textarea
              className="toolCode"
              spellCheck={false}
              required
              value={output}
              onChange={(e) => response(e.target.value)}
            />
          </Field>
          <Field label={t("Zugriff", "Access")}>
            <select value={d.risk} onChange={(e) => f("risk", e.target.value)}>
              {Object.entries(risks()).map(([k, v]) => (
                <option
                  key={k}
                  value={k}
                  disabled={
                    k === "read" &&
                    d.protocol === "openapi" &&
                    d.method !== "GET"
                  }
                >
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t("Empfängerfeld", "Recipient field")}
            hint={t(
              "Pflichtfeld aus der Eingabe angeben. Ohne Angabe ist das Ziel der Empfänger.",
              "Choose a required input property. If omitted, the target is the recipient.",
            )}
          >
            <input
              required={d.source === "email" && d.risk !== "read"}
              value={d.recipient}
              onChange={(e) => f("recipient", e.target.value)}
            />
          </Field>
          <Field label={t("Zeitlimit (s)", "Timeout (s)")}>
            <input
              type="number"
              min={1}
              max={90}
              required
              value={d.timeout}
              onChange={(e) => f("timeout", Number(e.target.value))}
            />
          </Field>
          <Field label={t("Antwortlimit (KiB)", "Response limit (KiB)")}>
            <input
              type="number"
              min={1}
              max={512}
              required
              value={d.maxKB}
              onChange={(e) => f("maxKB", Number(e.target.value))}
            />
          </Field>
          <Field
            label={t("Preisobergrenze je Aufruf", "Cost ceiling per call")}
          >
            <input
              type="number"
              step="any"
              min={0}
              value={d.price ?? ""}
              placeholder={t("Unbekannt", "Unknown")}
              onChange={(e) =>
                f(
                  "price",
                  e.target.value === "" ? null : Number(e.target.value),
                )
              }
            />
          </Field>
          <Field label={t("Währung", "Currency")}>
            <input
              pattern="[A-Z]{3}"
              required
              value={d.currency}
              onChange={(e) => f("currency", e.target.value.toUpperCase())}
            />
          </Field>
        </div>
        <Field label={t("Wirkung des Aufrufs", "Effect of running this tool")}>
          <input
            required
            value={d.consequence}
            onChange={(e) => f("consequence", e.target.value)}
          />
        </Field>
        <details className="expand">
          <summary>
            {t(
              "Freigaben und zusätzliche Rechte",
              "Sharing and required permissions",
            )}
          </summary>
          <p>
            {t(
              "Ohne Freigabe haben nur Administratoren Zugriff.",
              "Without grants only administrators have access.",
            )}
          </p>
          <h3>{t("Gruppen", "Groups")}</h3>
          {list("groups", admin.data?.groups || [])}
          <h3>{t("Konten", "Accounts")}</h3>
          {list("users", admin.data?.users || [])}
          <h3>
            {t(
              "Erforderliche Rechte zusätzlich zu Werkzeuge",
              "Required rights in addition to Tools",
            )}
          </h3>
          {list(
            "rights",
            (admin.data?.features || [])
              .filter((k: string) => k !== "tools")
              .map((k: string) => ({ id: k, name: k })),
          )}
        </details>
        <CheckBox
          label={t("Werkzeug aktiviert", "Enabled")}
          value={d.active}
          onChange={(v) => f("active", v)}
        />
        {tool && (
          <small>
            {t(
              "Eine neue Version löscht für alle Konten bisherige Zugänge, Regeln und Aufrufergebnisse dieses Werkzeugs.",
              "Saving a new version removes credentials, rules and call results for this tool across all accounts.",
            )}
          </small>
        )}
        <button className="primary" disabled={!selected}>
          {t("Version speichern", "Save version")}
        </button>
      </form>
    </Modal>
  );
}
function Connection({ tool, close }: { tool: Obj; close: () => void }) {
  const [secret, key] = useState("");
  return (
    <Modal title={tool.name} close={close}>
      <div className="stack">
        <code className="route">{tool.target}</code>
        <p>
          {risks()[tool.risk]} · {tool.consequence}
        </p>
        <small>
          {t("Erforderliche Rechte", "Required permissions")} ·{" "}
          {["tools", ...tool.rights].join(", ")}
        </small>
        {tool.connectedAt && (
          <small>
            {t("Verbunden seit", "Connected since")} {date(tool.connectedAt)}
          </small>
        )}
        <Field
          label={t("Persönlicher Zugangsschlüssel", "Personal access token")}
          hint={t(
            "Nur für dein Konto und dieses Werkzeug. Trennen oder Ersetzen löscht Ergebnisse, Suchindizes und Leseregeln. Bereits gespeicherte Chatantworten bleiben erhalten.",
            "For your account and this tool. Disconnecting or replacing deletes results, search indexes and read rules. Existing chat replies are retained.",
          )}
        >
          <input
            autoComplete="new-password"
            type="password"
            value={secret}
            onChange={(e) => key(e.target.value)}
          />
        </Field>
        <div className="formbuttons">
          {tool.connected && (
            <Action
              className="danger"
              onRun={async () => {
                if (
                  confirm(
                    t(
                      "Trennen und Ergebnisse löschen?",
                      "Disconnect and delete results?",
                    ),
                  )
                ) {
                  await del(
                    "tools/" +
                      tool.id +
                      "/credential?ifMatch=" +
                      tool.credentialId,
                  );
                  await refresh();
                  close();
                }
              }}
            >
              <Unplug />
              {t("Trennen", "Disconnect")}
            </Action>
          )}
          <Action
            className="primary"
            disabled={!secret}
            onRun={async () => {
              if (
                tool.connected &&
                !confirm(
                  t(
                    "Zugang ersetzen und bisherige Ergebnisse, Suchindizes und Regeln löschen?",
                    "Replace access and delete prior results, indexes and rules?",
                  ),
                )
              )
                return;
              await put("tools/" + tool.id + "/credential", {
                key: secret,
                existing: tool.credentialId || "",
                rev: tool.rev,
                connectionRev: tool.connectionRev,
              });
              await refresh();
              close();
            }}
          >
            <KeyRound />
            {tool.connected
              ? t("Erneut anmelden", "Reconnect")
              : t("Verbinden", "Connect")}
          </Action>
        </div>
      </div>
    </Modal>
  );
}
export function ToolRun({ tool, close }: { tool: Obj; close: () => void }) {
  const h = useHub(),
    [args, set] = useState(tool.savedRule ? pretty(tool.savedRule.args) : "{}"),
    [pending, view] = useState<Obj>(),
    [result, display] = useState<Obj>(),
    [remember, keep] = useState(false),
    [busy, running] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const active = useRef<string | null>(null);
  const context = {
    project: h.project?.id,
    chat: h.cid,
    local: h.local,
    temporary: h.temp,
  };
  const body = () => ({
    ...context,
    args: parse(args),
    release: tool.releaseId,
    rev: tool.rev,
    connectionRev: tool.connectionRev,
  });
  function cancel() {
    const id = active.current;
    active.current = null;
    ctrl.current?.abort();
    if (id)
      void post("tool-actions/" + id + "/cancel")
        .catch(() => undefined)
        .finally(refresh);
  }
  useEffect(() => () => cancel(), []);
  async function reject() {
    if (pending) {
      await post("tool-actions/" + pending.id + "/reject");
      active.current = null;
      keep(false);
      view(undefined);
      await refresh();
    }
  }
  async function review() {
    keep(false);
    const request = body();
    const proposed = await post("tools/" + tool.id + "/preview", request);
    if (tool.savedRule && proposed.ruleId !== tool.savedRule.id) {
      await post("tool-actions/" + proposed.id + "/reject");
      await refresh();
      throw Error(
        t(
          "Leseregel oder Kontext geändert. Bitte neu auswählen.",
          "Read rule or context changed. Please select it again.",
        ),
      );
    }
    active.current = proposed.id;
    view(proposed);
  }
  async function execute() {
    if (!pending || busy) return;
    running(true);
    active.current = pending.id;
    try {
      const request = { ...body(), token: pending.token, remember };
      await post("tool-actions/" + pending.id + "/approve", request);
      if (active.current !== pending.id) return;
      ctrl.current = new AbortController();
      display(
        await call(
          "tool-actions/" + pending.id + "/execute",
          "POST",
          request,
          ctrl.current.signal,
        ),
      );
    } catch (e) {
      if ((e as Error).name === "AbortError")
        good(
          t(
            "Abbruch angefordert. Bitte Verlauf prüfen.",
            "Stop requested. Check history.",
          ),
        );
      else fail(e);
    } finally {
      running(false);
      view(undefined);
      active.current = null;
      ctrl.current = null;
      void refresh();
    }
  }
  return (
    <Modal
      title={tool.name}
      close={() => {
        cancel();
        close();
      }}
      size="medium"
    >
      <div className="stack toolsForm">
        <p>{tool.description}</p>
        <dl className="toolDetails">
          <dt>{t("Ziel", "Target")}</dt>
          <dd>{pending?.target || tool.target}</dd>
          <dt>{t("Zugriff", "Access")}</dt>
          <dd>
            {risks()[tool.risk]} · {tool.protocol} · v{tool.rev}
          </dd>
          <dt>{t("Rechte", "Permissions")}</dt>
          <dd>{["tools", ...tool.rights].join(", ")}</dd>
          <dt>{t("Grenzen", "Limits")}</dt>
          <dd>
            {tool.timeout} s · {tool.maxKB} KiB
          </dd>
        </dl>
        {!result && !pending && (
          <>
            <details className="expand">
              <summary>{t("Schemata prüfen", "Review schemas")}</summary>
              <pre className="toolRun">
                {pretty({ input: tool.input, output: tool.output })}
              </pre>
            </details>
            <Field label={t("Eingabe (JSON)", "Input (JSON)")}>
              <textarea
                className="toolCode"
                readOnly={!!tool.savedRule}
                spellCheck={false}
                value={args}
                onChange={(e) => set(e.target.value)}
              />
            </Field>
            <Action className="primary" onRun={review}>
              <Eye />
              {t("Vorschau erstellen", "Review request")}
            </Action>
          </>
        )}
        {pending && (
          <>
            <h3>{t("Diesen Aufruf prüfen", "Review this request")}</h3>
            <dl className="toolDetails">
              <dt>{t("Empfänger", "Recipient")}</dt>
              <dd>{pending.recipient}</dd>
              <dt>{t("Kosten", "Cost")}</dt>
              <dd>
                {pending.price == null
                  ? t("Unbekannt", "Unknown")
                  : pending.price + " " + pending.currency}
              </dd>
              <dt>{t("Folge", "Effect")}</dt>
              <dd>{pending.consequence}</dd>
            </dl>
            <pre className="toolRun">{pretty(pending.args)}</pre>
            {pending.ruleExpires && (
              <small>
                {t("Leseregel gültig bis", "Read rule valid until")}{" "}
                {date(pending.ruleExpires)}
              </small>
            )}
            {pending.canRemember && !pending.rule && (
              <CheckBox
                disabled={busy}
                value={remember}
                onChange={keep}
                label={t(
                  "Diesen identischen Lesezugriff für 7 Tage zulassen",
                  "Allow this exact read for 7 days",
                )}
              />
            )}
            {busy ? (
              <button onClick={cancel}>
                <Square />
                {t("Abbrechen", "Stop")}
              </button>
            ) : (
              <div className="formbuttons">
                <Action onRun={reject}>{t("Ablehnen", "Reject")}</Action>
                <Action className="primary" onRun={execute}>
                  <Check />
                  {pending.rule
                    ? t("Mit Leseregel ausführen", "Run under read rule")
                    : remember
                      ? t("Zulassen und ausführen", "Allow and run")
                      : t("Nur diesmal ausführen", "Run once")}
                </Action>
              </div>
            )}
          </>
        )}
        {result && (
          <>
            <h3>{states()[result.state] || result.state}</h3>
            {result.result != null && (
              <pre className="toolRun">{pretty(result.result)}</pre>
            )}
            <p>{result.detail}</p>
          </>
        )}
      </div>
    </Modal>
  );
}
function Actions() {
  const { data, error, refetch } = useData<Obj[]>(
    "tool-actions?summary=true",
    15000,
  );
  return error ? (
    <Issue error={error} retry={refetch} />
  ) : !data ? (
    <Busy />
  ) : !data.length ? (
    <Empty icon={History} title={t("Noch keine Aufrufe", "No calls yet")} />
  ) : (
    <div className="dataList toolList">
      {data.map((item) => (
        <details key={item.id} className="expand">
          <summary>
            {item.name} · {states()[item.state] || item.state} ·{" "}
            {date(item.created)}
          </summary>
          <div className="stack tight">
            <p>{item.detail}</p>
            <small>
              {item.target} · {item.duration ?? "–"} ms · v{item.rev}
            </small>
            {item.hasResult && <SavedResult item={item} />}
            {item.resultDeleted && (
              <small>{t("Ergebnis gelöscht", "Result deleted")}</small>
            )}
            {item.sent && (
              <small>
                {t(
                  "Die Anfrage wurde an das Ziel übergeben.",
                  "The request was submitted to the target.",
                )}
              </small>
            )}
            {["pending", "approved", "running"].includes(item.state) && (
              <Action
                onRun={async () => {
                  await post("tool-actions/" + item.id + "/cancel");
                  await refresh();
                }}
              >
                <Square />
                {t("Abbrechen", "Cancel")}
              </Action>
            )}
            {item.source && (
              <small>
                {t(
                  "Dieses Ergebnis kannst du im Rechercheplan auswählen.",
                  "This result is available in your research plan.",
                )}
              </small>
            )}
            {item.rule && (
              <Action
                onRun={async () => {
                  await del(
                    "tools/" + item.tool + "/rule?ruleId=" + item.ruleId,
                  );
                  await refresh();
                }}
              >
                {t("Leseregel widerrufen", "Revoke read rule")}
              </Action>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}
function Versions({ tool, close }: { tool: Obj; close: () => void }) {
  const { data, error } = useData<Obj[]>("tools/" + tool.id + "/history");
  return (
    <Modal title={tool.name} close={close}>
      {error ? (
        <Issue error={error} />
      ) : !data ? (
        <Busy />
      ) : (
        data.map((o) => (
          <details key={o.rev} className="expand">
            <summary>
              v{o.rev} · {date(o.created)} · {o.name}
            </summary>
            <pre className="toolRun">{pretty(o.settings)}</pre>
          </details>
        ))
      )}
    </Modal>
  );
}
export default function Tools() {
  const h = useHub(),
    admin = h.user.role === "admin",
    list = useData<Obj[]>("tools"),
    [choice, show] = useState<Obj>(),
    [diagnosis, probeResult] = useState<Obj>(),
    [term, search] = useState(""),
    [tab, pick] = useState("functions");
  const allowedTools = list.data?.filter(
    (o) =>
      !h.project?.meta.isolated &&
      (!Array.isArray(h.project?.meta.tools) ||
        h.project.meta.tools.includes(o.id)),
  );
  const visible = allowedTools?.filter(
    (o) =>
      (o.name + " " + o.description + " " + o.target)
        .toLowerCase()
        .includes(term.toLowerCase()) &&
      (tab === "functions" ? o.source === "api" : o.source !== "api"),
  );
  const close = () => show(undefined);
  async function probe(o: Obj) {
    if (
      !confirm(
        (o.protocol === "mcp"
          ? t(
              "MCP-Werkzeugliste mit deinem Zugang prüfen bei ",
              "Check MCP tools using your credentials at ",
            )
          : t(
              "Verbindung per OPTIONS mit deinem Zugang prüfen bei ",
              "Test connectivity via OPTIONS using your credentials at ",
            )) +
          o.target +
          "?",
      )
    )
      return;
    probeResult(undefined);
    const result = await post("tools/" + o.id + "/test", {
      rev: o.rev,
      connectionRev: o.connectionRev,
      project: h.project?.id,
      chat: h.cid,
      local: h.local,
      temporary: h.temp,
    });
    probeResult({
      id: o.id,
      credential: o.credentialId,
      rev: o.rev,
      connectionRev: o.connectionRev,
      ...result,
    });
    good(
      (o.protocol === "mcp"
        ? t("MCP-Funktion gefunden", "MCP function found")
        : t(
            "Ziel erreichbar. Zugriffsrechte beim Aufruf prüfen.",
            "Target reachable. Access is checked when invoked.",
          )) +
        " · " +
        result.ms +
        " ms",
    );
  }
  return (
    <div className="stack toolList">
      <Tabs
        tabs={{
          functions: t("Funktionen", "Functions"),
          connectors: t("Konnektoren", "Connectors"),
          access: t("Zugänge", "Access"),
          history: t("Verlauf", "History"),
        }}
        value={tab}
        change={pick}
      />
      {tab === "access" ? (
        <AccessList
          tools={allowedTools || []}
          start={(tool) => show({ mode: "run", tool })}
        />
      ) : tab === "history" ? (
        <Actions />
      ) : (
        <>
          <div className="formbar">
            <Find value={term} onChange={search} />
            {admin && (
              <button
                className="primary"
                onClick={() => show({ mode: "edit" })}
              >
                <Plus />
                {t("Werkzeug", "Tool")}
              </button>
            )}
          </div>
          {list.error ? (
            <Issue error={list.error} retry={list.refetch} />
          ) : !visible ? (
            <Busy />
          ) : !visible.length ? (
            <Empty
              icon={Wrench}
              title={t("Keine passenden Werkzeuge", "No matching tools")}
            />
          ) : (
            <div className="dataList">
              {visible.map((o) => (
                <div key={o.id} className="entry">
                  <div className="entryName">
                    <strong>
                      {o.name} · v{o.rev}
                    </strong>
                    <p>{o.description}</p>
                    <small>
                      {kinds()[o.source]} · {risks()[o.risk]} · {o.target} ·{" "}
                      {o.external
                        ? t("Extern", "External")
                        : t("Lokal", "Local")}
                    </small>
                    {o.needsReview ? (
                      <small>
                        {t(
                          "Verbindung geändert. Vor Freigabe bearbeiten und prüfen.",
                          "Connection changed. Review before enabling.",
                        )}
                      </small>
                    ) : (
                      !o.active && <small>{t("Deaktiviert", "Disabled")}</small>
                    )}
                    {diagnosis &&
                      diagnosis.id === o.id &&
                      diagnosis.credential === o.credentialId &&
                      diagnosis.rev === o.rev &&
                      diagnosis.connectionRev === o.connectionRev && (
                        <small role="status" className="toolDiagnostic">
                          {date(diagnosis.checked)} · {diagnosis.ms} ms ·{" "}
                          {diagnosis.verification === "catalog"
                            ? diagnosis.schemaMatches
                              ? t(
                                  "MCP-Funktion und Schemata stimmen überein.",
                                  "MCP operation and schemas match.",
                                )
                              : t(
                                  "Abweichende MCP-Schemata. Konfiguration prüfen.",
                                  "MCP schemas differ. Review configuration.",
                                )
                            : t(
                                "OPTIONS erfolgreich. Die Berechtigung für Nutzdaten wird erst beim Aufruf geprüft.",
                                "OPTIONS succeeded. Data authorization is checked on invocation.",
                              )}{" "}
                          {t("Rechte", "Permissions")} ·{" "}
                          {diagnosis.rights.join(", ")}
                        </small>
                      )}
                    {o.hasRule && (
                      <Action
                        onRun={async () => {
                          await del("tools/" + o.id + "/rule");
                          await refresh();
                        }}
                      >
                        {t("Leseregeln widerrufen", "Revoke read rules")}
                      </Action>
                    )}
                  </div>
                  <div className="sheetActions">
                    {o.auth === "personal" && (
                      <button
                        disabled={!o.active}
                        onClick={() => show({ mode: "connect", tool: o })}
                      >
                        <Plug />
                        {o.connected
                          ? t("Verbunden", "Connected")
                          : t("Verbinden", "Connect")}
                      </button>
                    )}
                    {o.connected && o.active && (
                      <Action
                        onRun={() => probe(o)}
                        title={t("Verbindung prüfen", "Test connection")}
                        aria-label={t("Verbindung prüfen", "Test connection")}
                      >
                        <FlaskConical />
                      </Action>
                    )}
                    <button
                      disabled={!o.active || !o.connected}
                      onClick={() => show({ mode: "run", tool: o })}
                    >
                      <Play />
                      {t("Aufrufen", "Run")}
                    </button>
                    {admin && (
                      <Drop
                        align="end"
                        items={[
                          {
                            icon: Pencil,
                            label: t("Bearbeiten", "Edit"),
                            click: () => show({ mode: "edit", tool: o }),
                          },
                          {
                            icon: History,
                            label: t("Versionen", "Versions"),
                            click: () => show({ mode: "versions", tool: o }),
                          },
                          {
                            icon: Power,
                            label: o.active
                              ? t("Deaktivieren", "Disable")
                              : t("Aktivieren", "Enable"),
                            disabled: o.needsReview,
                            click: async () => {
                              if (
                                confirm(
                                  t(
                                    "Änderung löscht Zugänge, Regeln und Aufrufergebnisse dieses Werkzeugs für alle Konten. Fortfahren?",
                                    "Changing this tool removes its credentials, rules and call results across all accounts. Continue?",
                                  ),
                                )
                              ) {
                                await put("tools/" + o.id, {
                                  ...o,
                                  active: !o.active,
                                });
                                await refresh();
                              }
                            },
                          },
                        ]}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {choice?.mode === "edit" && <Editor tool={choice.tool} close={close} />}
      {choice?.mode === "connect" && (
        <Connection tool={choice.tool} close={close} />
      )}
      {choice?.mode === "run" && <ToolRun tool={choice.tool} close={close} />}
      {choice?.mode === "versions" && (
        <Versions tool={choice.tool} close={close} />
      )}
    </div>
  );
}

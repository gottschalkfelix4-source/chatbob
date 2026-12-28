import { useState, useEffect } from "react";
import {
  Plug,
  Plus,
  ChevronRight,
  Copy,
  Pencil,
  Trash2,
  Power,
  RefreshCw,
  ShieldCheck,
  Check,
  Lock,
  Cloud,
  Boxes,
  Play,
  KeyRound,
  CloudOff,
  Settings2,
} from "lucide-react";
import {
  type Obj,
  type Item,
  good,
  t,
  date,
  lang,
  patch,
  post,
  put,
  del,
  run,
  fail,
  call,
  useData,
  invalidate,
} from "./api";
import { useHub } from "./state";
import {
  CheckBox,
  Action,
  Field,
  Find,
  Icon,
  Drop,
  Busy,
  Issue,
  Empty,
  Modal,
  Tabs,
} from "./ui";

export const serviceLabels = () => ({
  title: t("Titel", "Titles"),
  summary: t("Zusammenfassung", "Summary"),
  memory: t("Gedächtnis", "Memory"),
  embedding: "Embeddings",
  rerank: "Reranking",
  ocr: "OCR",
  stt: t("Spracherkennung", "Speech recognition"),
  tts: t("Sprachausgabe", "Text to speech"),
  realtime: t("Echtzeit", "Realtime"),
  image: t("Bilder", "Images"),
  video: "Video",
  audio: "Audio",
  search: t("Websuche", "Web search"),
  social: "Social",
});
export const capNames = () => ({
  text: "Text",
  stream: "Streaming",
  vision: t("Bildeingabe", "Image input"),
  audio: t("Audioeingabe", "Audio input"),
  video: "Video",
  file: t("Datei", "File"),
  imageOut: t("Bildausgabe", "Image output"),
  audioOut: t("Audioausgabe", "Audio output"),
  tools: "Tool calling",
  parallel: t("Parallele Tools", "Parallel tools"),
  structured: "JSON",
  reasoning: t("Denkaufwand", "Reasoning"),
  cache: "Prompt cache",
  realtime: t("Echtzeit", "Realtime"),
});
export function Multi({
  items,
  value,
  change,
}: {
  items: Obj[];
  value: string[];
  change: (v: string[]) => void;
}) {
  return (
    <div className="matrix">
      {items.map((o) => (
        <CheckBox
          key={o.id}
          label={o.name}
          value={value.includes(o.id)}
          onChange={(v) =>
            change(v ? [...value, o.id] : value.filter((x) => x !== o.id))
          }
        />
      ))}
    </div>
  );
}
export function JsonField({
  label,
  value,
  update,
  hint,
}: {
  label: string;
  value: Obj;
  update: (d: Obj) => void;
  hint?: string;
}) {
  const [raw, set] = useState(JSON.stringify(value, null, 2));
  return (
    <Field label={label} hint={hint}>
      <textarea
        value={raw}
        rows={3}
        className="mono"
        spellCheck={false}
        onChange={(e) => {
          set(e.target.value);
          try {
            const v = JSON.parse(e.target.value);
            if (!v || Array.isArray(v) || typeof v !== "object") throw Error();
            update(v);
            e.target.setCustomValidity("");
          } catch {
            e.target.setCustomValidity(t("JSON prüfen", "Check JSON"));
          }
        }}
      />
    </Field>
  );
}
export function Limits({ v, change }: { v: Obj; change: (v: Obj) => void }) {
  const fields = {
    concurrent: t("Gleichzeitig", "Concurrent"),
    messages: t("Nachrichten", "Messages"),
    input: "Input tokens",
    output: "Output tokens",
    minutes: t("Sprachminuten", "Voice minutes"),
    images: t("Bilder", "Images"),
    fileMB: "MB / " + t("Datei", "file"),
    storageMB: t("Speicher MB", "Storage MB"),
    toolSeconds: t("Werkzeuge s", "Tool seconds"),
    cost: t("Kosten", "Cost"),
    periodHours: t("Zeitraum in h", "Period in h"),
    warn: t("Warnung bei %", "Warn at %"),
  };
  return (
    <details className="expand">
      <summary>{t("Kontingente", "Quotas")}</summary>
      <p className="caption">
        {t(
          "Leer lässt den Wert offen. Gruppenlimits bleiben wirksam.",
          "Blank leaves a limit unset. Group limits still apply.",
        )}
      </p>
      <div className="matrix">
        {Object.entries(fields).map(([k, label]) => (
          <Field key={k} label={label}>
            <input
              type="number"
              step="any"
              min={0}
              value={v[k] ?? ""}
              onChange={(e) => {
                const x = { ...v };
                if (e.target.value === "") delete x[k];
                else x[k] = Number(e.target.value);
                change(x);
              }}
            />
          </Field>
        ))}
      </div>
    </details>
  );
}
export function ConnectionForm({
  o,
  personal,
  admin,
  close,
  after,
}: {
  o?: Obj;
  personal: boolean;
  admin?: Obj;
  close: () => void;
  after: (id: string) => void;
}) {
  const [d, set] = useState<Obj>({
    name: o?.name || "",
    url: "",
    protocol: "chat",
    header: "Authorization",
    forwarding: true,
    personal,
    active: true,
    autoServices: !personal && !o?.id,
    ...o?.meta,
  });
  const f = (k: string, v: any) => set((old) => ({ ...old, [k]: v }));
  const [routes, display] = useState<Obj>(),
    [error, err] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (d.url)
        post("connections/preview", d)
          .then(display)
          .catch(() => display(undefined));
    }, 250);
    return () => clearTimeout(timer);
  }, [d.url, d.protocol, d.routes]);
  return (
    <Modal
      title={
        o?.id
          ? t("Verbindung bearbeiten", "Edit connection")
          : t("Neue Verbindung", "New connection")
      }
      close={close}
      size="medium"
    >
      <form
        className="stack"
        autoComplete="off"
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          err("");
          try {
            const r = await put("connections/" + (o?.id || "new"), d);
            await invalidate("connections", "catalog");
            after(r.id);
          } catch (x) {
            err((x as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <div className="cols">
          <Field label={t("Name", "Name")}>
            <input
              required
              value={d.name}
              placeholder="Inference"
              onChange={(e) => f("name", e.target.value)}
            />
          </Field>
          <Field label={t("Protokoll", "Protocol")}>
            <select
              value={d.protocol}
              onChange={(e) => {
                f("protocol", e.target.value);
                f(
                  "header",
                  e.target.value === "google"
                    ? "x-goog-api-key"
                    : e.target.value === "anthropic"
                      ? "x-api-key"
                      : "Authorization",
                );
              }}
            >
              <option value="chat">OpenAI · Chat Completions</option>
              <option value="responses">OpenAI · Responses</option>
              <option value="ollama">Ollama</option>
              <option value="google">Google Gemini</option>
              <option value="anthropic">Anthropic Messages</option>
            </select>
          </Field>
        </div>
        <Field label={t("Basis-URL", "Base URL")}>
          <input
            required
            value={d.url}
            type="url"
            placeholder="https://inference.example.test/team/v1"
            onChange={(e) => f("url", e.target.value)}
          />
        </Field>
        {routes && (
          <code className="route">
            {routes.chat}
            <br />
            {routes.models}
          </code>
        )}
        <div className="cols">
          <Field label={t("Anmeldung", "Authentication")}>
            <select
              value={d.header}
              onChange={(e) => f("header", e.target.value)}
            >
              {["Authorization", "x-api-key", "api-key", "x-goog-api-key"].map(
                (v) => (
                  <option key={v} value={v}>
                    {v === "Authorization" ? "Bearer" : v}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label={t("API-Schlüssel", "API key")}>
            <input
              autoComplete="new-password"
              type="password"
              placeholder={
                o?.keySet
                  ? "••••••••••••"
                  : d.internal
                    ? t("Optional", "Optional")
                    : ""
              }
              required={!d.internal && !o?.keySet}
              onChange={(e) => f("key", e.target.value)}
            />
          </Field>
        </div>
        {o?.keySet && (
          <CheckBox
            label={t("Gespeicherten Schlüssel entfernen", "Remove stored key")}
            value={d.removeKey}
            onChange={(v) => f("removeKey", v)}
          />
        )}
        {!personal && (
          <>
            <CheckBox
              label={t("Internes Netzwerkziel", "Internal network destination")}
              value={d.internal}
              onChange={(v) => {
                f("internal", v);
                f("approved", false);
              }}
            />
            {d.internal && (
              <div className="stack tight block">
                <CheckBox
                  label={t(
                    "Das Gateway kann Daten weiterleiten",
                    "Gateway may forward data",
                  )}
                  value={d.forwarding}
                  onChange={(v) => f("forwarding", v)}
                />
                {!admin?.internal && (
                  <Action
                    onRun={async () => {
                      await patch("admin/settings", { allowInternal: true });
                      await invalidate("admin/state");
                    }}
                  >
                    {t(
                      "Interne Ziele für Administratoren zulassen",
                      "Allow internal destinations for administrators",
                    )}
                  </Action>
                )}
                <CheckBox
                  label={t(
                    "Dieses Ziel und die aufgelösten Adressen freigeben",
                    "Approve this target and its resolved addresses",
                  )}
                  value={d.approved}
                  onChange={(v) => f("approved", v)}
                />
              </div>
            )}
          </>
        )}
        <details className="expand">
          <summary>
            {t(
              "Transport, Routen und Freigabe",
              "Transport, routes and access",
            )}
          </summary>
          <div className="stack">
            <Field label={t("Beschreibung", "Description")}>
              <input
                value={d.description || ""}
                onChange={(e) => f("description", e.target.value)}
              />
            </Field>
            <div className="cols">
              <Field label={t("Umgebung", "Environment")}>
                <input
                  value={d.environment || ""}
                  maxLength={120}
                  onChange={(e) => f("environment", e.target.value)}
                />
              </Field>
              <Field label={t("Kürzel oder Symbol", "Short label or icon")}>
                <input
                  maxLength={12}
                  value={d.icon || ""}
                  onChange={(e) => f("icon", e.target.value)}
                />
              </Field>
            </div>
            <div className="cols">
              {Object.entries({
                priority: t("Priorität", "Priority"),
                connect: "Connect (s)",
                idle: "Idle (s)",
                timeout: "Timeout (s)",
                queue: t("Wartezeit (s)", "Queue (s)"),
              }).map(([k, l]) => (
                <Field key={k} label={l}>
                  <input
                    type="number"
                    value={d[k] ?? ""}
                    onChange={(e) => f(k, Number(e.target.value))}
                  />
                </Field>
              ))}
            </div>
            <small>
              {t(
                "Eine gleichzeitige Anfrage pro Host, auch über mehrere Modelle hinweg.",
                "One request at a time per host, shared across models.",
              )}
            </small>
            <JsonField
              label={t("Relative Routen", "Relative routes")}
              value={d.routes || {}}
              update={(v) => f("routes", v)}
              hint="models, chat, stt, tts, embedding, rerank, image"
            />
            <JsonField
              label={t("Zusätzliche Header", "Extra headers")}
              value={d.headers || {}}
              update={(v) => f("headers", v)}
            />
            {!personal && (
              <>
                <Field label={t("Vertrauensanker (PEM)", "Trust anchor (PEM)")}>
                  <textarea
                    value={d.ca || ""}
                    onChange={(e) => f("ca", e.target.value)}
                  />
                </Field>
                <Field
                  label={t(
                    "Zugelassene Modell-IDs (eine pro Zeile)",
                    "Allowed models (one per line)",
                  )}
                >
                  <textarea
                    value={(d.allowedModels || []).join("\n")}
                    onChange={(e) =>
                      f(
                        "allowedModels",
                        e.target.value ? e.target.value.split("\n") : [],
                      )
                    }
                  />
                </Field>
                <p>
                  {t("Zugriff weiter einschränken", "Further restrict access")}
                </p>
                <CheckBox
                  label={t(
                    "Nur ausgewählte Konten und Gruppen zulassen, auch bei Administratoren",
                    "Only selected accounts and groups, including administrators",
                  )}
                  value={!!d.restricted}
                  onChange={(v) => f("restricted", v)}
                />
                {d.restricted && (
                  <small>
                    {t(
                      "Nur der Eigentümer kann die Verbindung verwalten. Wähle dein Konto aus, wenn du den Dienst nutzen möchtest.",
                      "Only the owner can manage this connection. Select yourself to use this service.",
                    )}
                  </small>
                )}
                <Multi
                  items={admin?.groups || []}
                  value={d.allowedGroups || []}
                  change={(v) => f("allowedGroups", v)}
                />
                <Multi
                  items={admin?.users || []}
                  value={d.allowedUsers || []}
                  change={(v) => f("allowedUsers", v)}
                />
              </>
            )}
          </div>
        </details>
        <Limits v={d.limits || {}} change={(v) => f("limits", v)} />
        {error && <Issue error={error} />}
        {!o?.id && (
          <small>
            {t(
              "Beim Speichern wird die Modellliste abgerufen. Gemeldete Chatmodelle werden automatisch hinzugefügt.",
              "Saving fetches the catalog and adds reported chat models.",
            )}
          </small>
        )}
        {!personal && (
          <CheckBox
            label={t(
              "Freie Sprach- und Suchdienste automatisch zuordnen",
              "Assign vacant speech and retrieval services automatically",
            )}
            value={!!d.autoServices}
            onChange={(v) => f("autoServices", v)}
          />
        )}
        <div className="formbuttons">
          <button type="button" onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button disabled={busy} className="primary">
            {t("Verbindung speichern", "Save connection")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ModelForm({
  o,
  co,
  admin,
  close,
  after,
}: {
  o: Obj;
  co: Obj;
  admin?: Obj;
  close: () => void;
  after: (id: string) => void;
}) {
  const [d, set] = useState<Obj>({
    name: o?.name || "",
    connection: co.id,
    exact: "",
    active: true,
    context: 8192,
    output: 1024,
    manualLimits: o?.id ? undefined : [],
    ...o?.meta,
  });
  const [error, err] = useState("");
  const update = (k: string, v: any) =>
    set((prev: Obj) => ({
      ...prev,
      [k]: v,
      ...(["context", "output", "input"].includes(k)
        ? { manualLimits: [...new Set([...(prev.manualLimits || []), k])] }
        : {}),
    }));
  return (
    <Modal
      title={
        o.id
          ? t("Modell bearbeiten", "Edit model")
          : t("Modell hinzufügen", "Add model")
      }
      close={close}
      size="medium"
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            try {
              const r = await put("models/" + (o.id || "new"), d);
              await invalidate("connections", "catalog", "admin/state");
              after(r.id);
            } catch (ex) {
              err((ex as Error).message);
            }
          });
        }}
      >
        <div className="cols">
          {Object.entries({
            exact: "Modell-ID",
            name: t("Anzeigename", "Display name"),
          }).map(([k, l]) => (
            <Field key={k} label={l}>
              <input
                required
                value={d[k]}
                readOnly={k === "exact" && !!o.id}
                onChange={(e) => update(k, e.target.value)}
              />
            </Field>
          ))}
        </div>
        <Field label={t("Beschreibung", "Description")}>
          <input
            value={d.description || ""}
            onChange={(e) => update("description", e.target.value)}
          />
        </Field>
        {d.reported?.id && (
          <div className="block">
            <strong>
              {t("Vom Anbieter gemeldet", "Reported by provider")}
            </strong>
            <p>{limitsLabel(d.reported)}</p>
            <small>
              {Object.entries(d.reported.caps || {})
                .filter(([, v]) => v)
                .map(([k]) => (capNames() as Obj)[k] || k)
                .join(" · ")}
            </small>
          </div>
        )}
        {d.effectiveLimits && (
          <small>
            {t("Wirksame Grenzen", "Effective limits")} · {limitsLabel(d)}
          </small>
        )}
        {Object.keys(d.documentedLimits || {}).length > 0 && (
          <small>
            {t("Laut AI-Router-Dokumentation", "AI Router documentation")} ·{" "}
            {limitsLabel(d.documentedLimits)}
          </small>
        )}
        <details className="expand">
          <summary>{t("Grenzen anpassen", "Adjust limits")}</summary>
          <div className="cols">
            {Object.entries({
              ...(d.separateLimits
                ? {}
                : { context: t("Kontext (Tokens)", "Context (tokens)") }),
              input: t("Max. Eingabe", "Max input"),
              output: t("Max. Ausgabe", "Max output"),
            }).map(([k, l]) => (
              <Field key={k} label={l}>
                <input
                  required={k !== "input"}
                  min="1"
                  type="number"
                  step="1"
                  value={d[k] || ""}
                  onChange={(e) =>
                    update(k, e.target.value ? Number(e.target.value) : null)
                  }
                />
              </Field>
            ))}
          </div>
          {d.manualLimits?.length > 0 && d.reported?.id && (
            <button
              type="button"
              onClick={() =>
                set({
                  ...d,
                  manualLimits: [],
                  context:
                    d.reported.context ||
                    (d.reported.input && d.reported.output
                      ? d.reported.input + d.reported.output
                      : d.context),
                  input: d.reported.input || null,
                  output: d.reported.output || d.output,
                })
              }
            >
              {t("Anbieterwerte übernehmen", "Use provider limits")}
            </button>
          )}
        </details>
        <CheckBox
          label={t("Aktiv", "Active")}
          value={d.active}
          onChange={(v) => update("active", v)}
        />
        {!co.meta.personal && (
          <>
            <div>
              <h3>{t("Modell freigeben", "Share model")}</h3>
              <small>
                {t(
                  "Ohne Auswahl nur für Administratoren verfügbar.",
                  "If empty, only administrators have access.",
                )}
              </small>
            </div>
            <Multi
              items={admin?.groups || []}
              value={d.allowedGroups || []}
              change={(v) => update("allowedGroups", v)}
            />
            <details className="expand">
              <summary>{t("Einzelne Konten", "Individual accounts")}</summary>
              <Multi
                items={admin?.users || []}
                value={d.allowedUsers || []}
                change={(v) => update("allowedUsers", v)}
              />
            </details>
          </>
        )}
        <details className="expand">
          <summary>
            {t("Fähigkeiten und Parameter", "Capabilities and parameters")}
          </summary>
          <div className="stack">
            <div className="cols">
              {Object.entries(capNames()).map(([k, label]) => (
                <Field
                  key={k}
                  label={label}
                  hint={
                    d.caps?.[k]?.at
                      ? date(d.caps[k].at)
                      : d.documentedCaps?.[k]
                        ? date(d.documentedCaps[k].at)
                        : undefined
                  }
                >
                  <select
                    value={
                      d.caps?.[k]?.state ||
                      d.documentedCaps?.[k]?.state ||
                      "unknown"
                    }
                    onChange={(e) =>
                      update("caps", {
                        ...d.caps,
                        [k]: {
                          state: e.target.value,
                          reason: t("Manuelle Einstellung", "Manual setting"),
                        },
                      })
                    }
                  >
                    {Object.entries({
                      unknown: t("Unbekannt", "Unknown"),
                      manual: t("Manuell aktiviert", "Manually enabled"),
                      unsupported: t("Nicht unterstützt", "Unsupported"),
                      tested: t("Getestet", "Tested"),
                      reported: t("Gemeldet", "Reported"),
                      ...(d.documentedCaps?.[k]
                        ? {
                            documented: t(
                              "Dokumentiert · AI Router",
                              "Documented · AI Router",
                            ),
                          }
                        : {}),
                    }).map(([v, n]) => (
                      <option
                        key={v}
                        value={v}
                        disabled={["tested", "reported", "documented"].includes(
                          v,
                        )}
                      >
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <JsonField
              label={t(
                "Freigegebene Parameter mit Standardwerten",
                "Allowed parameters with defaults",
              )}
              value={d.params || {}}
              update={(v) => update("params", v)}
              hint={
                "temperature, top_p, top_k, seed, stop, reasoning_effort, response_format"
              }
            />
            <div className="cols">
              {Object.entries({
                runtime: t("Laufzeitkontext", "Runtime context"),
                priceIn: t("Preis je 1 Mio. Eingabetokens", "Cost / 1M input"),
                priceOut: t(
                  "Preis je 1 Mio. Ausgabetokens",
                  "Cost / 1M output",
                ),
              }).map(([k, l]) => (
                <Field key={k} label={l}>
                  <input
                    type="number"
                    step="any"
                    value={d[k] ?? ""}
                    onChange={(e) =>
                      update(
                        k,
                        e.target.value === "" ? null : Number(e.target.value),
                      )
                    }
                  />
                </Field>
              ))}
            </div>
            <Field label={t("Währung", "Currency")}>
              <input
                value={d.currency || "EUR"}
                onChange={(e) => update("currency", e.target.value)}
              />
            </Field>
            <Field label={t("Lizenzhinweis", "License")}>
              <input
                value={d.license || ""}
                onChange={(e) => update("license", e.target.value)}
              />
            </Field>
            <Field label="Tags">
              <input
                value={d.tags?.join(",") || ""}
                onChange={(e) => update("tags", e.target.value.split(","))}
              />
            </Field>
          </div>
        </details>
        <Limits v={d.limits || {}} change={(v) => update("limits", v)} />
        {error && <Issue error={error} />}
        <div className="formbuttons">
          <button type="button" onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="primary">
            {t("Modell speichern", "Save model")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function limitsLabel(profile: Obj) {
  const m = profile.effectiveLimits || profile;
  const showContext =
    !profile.separateLimits ||
    profile.documentedLimits?.context ||
    profile.runtime;
  return [
    m.context && showContext
      ? t("Kontext ", "Context ") + m.context.toLocaleString(lang)
      : "",
    m.input ? t("Eingabe ", "Input ") + m.input.toLocaleString(lang) : "",
    m.output ? t("Ausgabe ", "Output ") + m.output.toLocaleString(lang) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function Connections({
  personal = false,
  admin,
  setup = false,
}: {
  personal?: boolean;
  admin?: Obj;
  setup?: boolean;
}) {
  const h = useHub(),
    query = useData<Obj>("connections"),
    [editing, edit] = useState<Obj>(),
    [selected, pick] = useState<string>(),
    [adding, add] = useState<Obj>(),
    [found, results] = useState<Obj[]>([]),
    [report, set] = useState<Obj>(),
    [term, search] = useState(""),
    [probing, probe] = useState<Obj>();
  const items = (query.data?.items || []).filter(
    (o: Obj) => !!o.meta.personal === personal,
  ) as Obj[];
  const co = items.find((c) => c.id === selected);
  async function test(o: Obj, action = "models", exact = "") {
    set(undefined);
    if (action === "models") results([]);
    const res = await post("connections/" + o.id + "/probe", {
      action,
      exact,
      confirmed: true,
    });
    set({ id: o.id, ...res });
    results(res.models || []);
    probe(undefined);
    await invalidate("connections", "catalog", "admin/state");
  }
  async function importChat(connection: string, exact: string) {
    await put("models/new", {
      name: exact,
      exact,
      connection,
      manualLimits: [],
    });
    await invalidate("connections", "catalog");
  }
  async function initialLoad(id: string) {
    const res = await post("connections/" + id + "/probe", {
      action: "models",
    });
    set({ id, ...res });
    results(res.models || []);
    for (const m of (res.models || [])
      .filter((m: Obj) => m.kind === "chat")
      .slice(0, 32))
      await importChat(id, m.id);
    await invalidate("connections", "catalog", "admin/state");
  }
  const clear = () => {
    set(undefined);
    results([]);
  };
  const remove = async (path: string) => {
    if (
      window.confirm(
        t(
          "Eintrag und zugehörige Freigaben entfernen?",
          "Remove this entry and related grants?",
        ),
      )
    ) {
      await del(path);
      await invalidate("connections", "catalog", "admin/state");
    }
  };
  if (query.error) return <Issue error={query.error} retry={query.refetch} />;
  if (!query.data) return <Busy />;
  return (
    <div className="stack wide">
      {setup && !personal && (
        <div className="stepNotice">
          <div className="steps">
            <Check />
            {t("Konto", "Account")}
            <i />
            <strong>2</strong>
            {t("Anbieter", "Provider")}
            <i />3 {t("Testchat", "Test chat")}
          </div>
          {h.catalog.models.length ? (
            <div className="formbar">
              <span>
                {t("Bereit für einen Test mit ", "Ready to test with ")}
                {h.catalog.models[0].name} · {h.catalog.models[0].provider}
              </span>
              <button className="primary" onClick={() => h.fresh()}>
                {t("Testchat starten", "Start test chat")}
                <ChevronRight />
              </button>
            </div>
          ) : (
            <p>
              {t(
                "Verbinde einen Dienst, trage die Modell-ID ein und prüfe eine Antwort.",
                "Connect a service, enter a model ID, then test a response.",
              )}
            </p>
          )}
        </div>
      )}
      <div className="formbar">
        <Find
          value={term}
          onChange={search}
          placeholder={t("Verbindungen durchsuchen", "Search connections")}
        />
        <button className="primary" onClick={() => edit({})}>
          <Plus />
          {t("Verbindung", "Connection")}
        </button>
      </div>
      {!items.length && (
        <Empty icon={Plug} title={t("Noch kein Anbieter", "No providers yet")}>
          <p>
            {t(
              "Lokale Modelle und externe APIs lassen sich unabhängig voneinander einrichten.",
              "Local models and remote APIs can be configured independently.",
            )}
          </p>
        </Empty>
      )}
      <div className="dataList">
        {items
          .filter((o) =>
            (o.name + " " + o.meta.url)
              .toLowerCase()
              .includes(term.toLowerCase()),
          )
          .map((o) => {
            const latest = Object.values(o.meta.tests || {}).sort(
              (a: any, b: any) => b.at - a.at,
            )[0] as Obj;
            return (
              <div key={o.id} className="entry">
                <button
                  className="grow"
                  onClick={() => {
                    pick(co?.id === o.id ? undefined : o.id);
                    clear();
                  }}
                >
                  {o.external ? <Cloud /> : <Lock />}
                  <span className="entryName">
                    <strong>
                      {o.meta.icon && o.meta.icon + " "}
                      {o.name}
                      {o.meta.environment && " · " + o.meta.environment}
                    </strong>
                    <small>{o.meta.url}</small>
                    <small>
                      {o.meta.protocol} · {o.models.length}{" "}
                      {t("Modelle", "models")} ·{" "}
                      {o.external
                        ? t("Extern", "External")
                        : t("Lokal", "Local")}
                      {o.keySet ? " · ••••••" : ""} ·{" "}
                      {o.meta.personal
                        ? t("Privat", "Private")
                        : o.meta.restricted ||
                            o.meta.allowedUsers.length ||
                            o.meta.allowedGroups.length
                          ? t("Begrenzt", "Restricted")
                          : t("Instanz", "Instance")}
                    </small>
                  </span>
                </button>
                <span className={"tag " + (latest?.ok ? "ok" : "")}>
                  {!o.meta.active
                    ? t("Inaktiv", "Disabled")
                    : latest
                      ? latest.ok
                        ? latest.ms + " ms"
                        : t("Fehler", "Error")
                      : t("Ungeprüft", "Untested")}
                </span>
                <Icon label={t("Bearbeiten", "Edit")} onClick={() => edit(o)}>
                  <Pencil />
                </Icon>
                <Drop
                  align="end"
                  items={[
                    {
                      icon: Copy,
                      label: t("Klonen", "Clone"),
                      click: () =>
                        edit({
                          ...o,
                          name: o.name + " (2)",
                          id: undefined,
                          keySet: false,
                        }),
                    },
                    {
                      icon: Power,
                      label: o.meta.active
                        ? t("Deaktivieren", "Disable")
                        : t("Aktivieren", "Enable"),
                      click: async () => {
                        await put("connections/" + o.id, {
                          ...o.meta,
                          name: o.name,
                          approved: true,
                          active: !o.meta.active,
                        });
                        await invalidate("connections", "catalog");
                      },
                    },
                    {
                      icon: Trash2,
                      danger: true,
                      label: t("Entfernen", "Remove"),
                      click: () => remove("connections/" + o.id),
                    },
                  ]}
                />
                <Icon
                  label={t("Modelle und Tests", "Models and tests")}
                  onClick={() => {
                    pick(co?.id === o.id ? undefined : o.id);
                    clear();
                  }}
                >
                  <ChevronRight />
                </Icon>
              </div>
            );
          })}
      </div>
      {co && (
        <div className="stack">
          <div className="subheading">
            <h2>{co.name}</h2>
            <div className="row wrap">
              <Action onRun={() => test(co)}>
                <RefreshCw />
                {t("Modellliste prüfen", "Check model list")}
              </Action>
              <button onClick={() => add({})}>
                <Plus />
                {t("Modell hinzufügen", "Add model")}
              </button>
            </div>
          </div>
          <code className="route">
            {co.effective.models}
            <br />
            {co.effective.chat}
          </code>
          {Object.entries(co.meta.tests || {}).map(([k, v]: [string, any]) => (
            <div key={k} className="row wrap caption">
              <b>{k}</b> {date(v.at)} · {v.ms} ms · {v.ok ? "OK" : v.error}
            </div>
          ))}
          {report &&
            report.id === co.id &&
            (report.error ? (
              <Issue error={report.error} />
            ) : (
              <p className="ok">
                {report.answer ||
                  report.models?.length +
                    " " +
                    t("Modelle gefunden", "models found")}
              </p>
            ))}
          {found.length > 0 && (
            <div className="choiceList">
              {found.map((m) => (
                <div key={m.id} className="entry">
                  <span className="entryName">
                    <strong>{m.id}</strong>
                    <small>
                      {[
                        (serviceLabels() as Obj)[m.kind] ||
                          (m.kind === "chat" ? "Chat" : ""),
                        limitsLabel(m),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  {["chat", "unknown"].includes(m.kind) &&
                    (!co.models.some((x: Obj) => x.meta.exact === m.id) ? (
                      <Action onRun={() => importChat(co.id, m.id)}>
                        <Plus />
                        {t("Übernehmen", "Add")}
                      </Action>
                    ) : (
                      <Check />
                    ))}
                </div>
              ))}
            </div>
          )}
          <div className="dataList">
            {co.models.map((m: Obj) => (
              <div key={m.id} className="entry">
                <button className="grow" onClick={() => add(m)}>
                  <Boxes />
                  <div className="entryName">
                    <strong>{m.name}</strong>
                    <small>
                      {m.meta.exact} · {limitsLabel(m.meta)}
                    </small>
                    <small>
                      {m.meta.allowedGroups
                        .map(
                          (gid: string) =>
                            admin?.groups.find((x: Obj) => x.id === gid)?.name,
                        )
                        .filter(Boolean)
                        .join(", ")}
                    </small>
                  </div>
                </button>
                <button className="longButton" onClick={() => probe(m)}>
                  <Play />
                  Test
                </button>
                <Icon
                  label={t("Modell bearbeiten", "Edit model")}
                  onClick={() => add(m)}
                >
                  <Pencil />
                </Icon>
                <Drop
                  align="end"
                  items={[
                    {
                      label: t("Testchat starten", "Start test chat"),
                      icon: Play,
                      click: () => {
                        h.fresh();
                        h.choose([m.id]);
                        h.insert(t("Wie viel ist 2 + 3?", "What is 2 + 3?"));
                      },
                    },
                    {
                      label: t("Modell entfernen", "Remove model"),
                      icon: Trash2,
                      danger: true,
                      click: () => remove("models/" + m.id),
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        </div>
      )}
      {editing && (
        <ConnectionForm
          o={editing}
          personal={personal}
          admin={admin}
          close={() => edit(undefined)}
          after={(id) => {
            pick(id);
            edit(undefined);
            clear();
            if (!editing.id) run(() => initialLoad(id));
          }}
        />
      )}
      {co && adding && (
        <ModelForm
          o={adding}
          co={co}
          admin={admin}
          close={() => add(undefined)}
          after={() => {
            add(undefined);
            clear();
          }}
        />
      )}
      {co && probing && (
        <Modal
          title={t("Modell prüfen", "Check model")}
          close={() => probe(undefined)}
        >
          <div className="stack">
            <p>
              {co.name} · {probing.meta.exact}
            </p>
            <p>
              {t(
                "Je Test eine neutrale Frage mit maximal 256 Ausgabetokens. Je nach Anbieter können Kosten entstehen.",
                "One neutral question per test, up to 256 output tokens. Your provider may charge for usage.",
              )}
            </p>
            <div className="row wrap">
              {["chat", "stream", "cancel"].map((k, i) => (
                <Action key={k} onRun={() => test(co, k, probing.meta.exact)}>
                  {["Chat", "Streaming", t("Abbruch", "Cancellation")][i]}
                </Action>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export function Services({ admin }: { admin: Obj }) {
  const co = useData<Obj>("connections"),
    [editing, edit] = useState<string>(),
    [d, set] = useState<Obj>({});
  const items = (co.data?.items || []).filter((o: Obj) => !o.meta.personal);
  const labels = serviceLabels() as Obj;
  const connection = items.find((x: Obj) => x.id === d.connection);
  return (
    <>
      <div className="dataList">
        {Object.entries(labels)
          .filter(([k]) => co.data?.services?.includes(k))
          .map(([k, label]) => {
            const builtin = k === "search" && admin.builtinSearch;
            const sv = builtin ? { connection: "builtin" } : admin.services[k],
              o = items.find((x: Obj) => x.id === sv?.connection);
            return (
              <div key={k} className="entry">
                <div className="entryName">
                  <strong>{label}</strong>
                  <small>
                    {builtin
                      ? t(
                          "Integrierte Websuche und Seitenabruf",
                          "Built-in search and page reading",
                        )
                      : o
                        ? o.name + " · " + sv.model
                        : t("Nicht eingerichtet", "Not configured")}
                  </small>
                </div>
                {o && (
                  <span className="tag">
                    {o.external ? t("Extern", "External") : t("Lokal", "Local")}
                  </span>
                )}
                <button
                  onClick={() => {
                    set(sv || {});
                    edit(k);
                  }}
                >
                  {o || builtin
                    ? t("Ändern", "Edit")
                    : t("Einrichten", "Configure")}
                </button>
              </div>
            );
          })}
      </div>
      {editing && (
        <Modal title={labels[editing]} close={() => edit(undefined)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await put("services/" + editing, d);
                await invalidate("admin/state", "catalog");
                edit(undefined);
              });
            }}
          >
            <Field label={t("Verbindung", "Connection")}>
              <select
                value={d.connection || ""}
                onChange={(e) => set({ connection: e.target.value })}
              >
                <option value="">{t("Deaktiviert", "Disabled")}</option>
                {editing === "search" && (
                  <option value="builtin">
                    {t(
                      "Integrierte Websuche · ohne Schlüssel",
                      "Built-in web search · no key required",
                    )}
                  </option>
                )}
                {items.map((x: Obj) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
            {connection && (
              <>
                <small>{connection.meta.url}</small>
                <Field label={t("Modell-ID", "Model ID")}>
                  <input
                    required
                    value={d.model || ""}
                    list="model-list"
                    onChange={(e) => set({ ...d, model: e.target.value })}
                  />
                  <datalist id="model-list">
                    {connection.models.map((m: Obj) => (
                      <option key={m.id}>{m.meta.exact}</option>
                    ))}
                  </datalist>
                </Field>
                {[
                  "image",
                  "video",
                  "audio",
                  "embedding",
                  "rerank",
                  "stt",
                  "tts",
                  "realtime",
                ].includes(editing) && (
                  <Field
                    label={
                      editing === "realtime"
                        ? t(
                            "EUR je Gesprächsrunde (Obergrenze)",
                            "EUR per turn (upper bound)",
                          )
                        : editing === "image"
                          ? t("EUR je Bild", "EUR per image")
                          : ["audio", "video"].includes(editing)
                            ? t(
                                "EUR je Ausgabesekunde",
                                "EUR per output second",
                              )
                            : t(
                                "EUR je Dienstanfrage (Obergrenze)",
                                "EUR per request (upper bound)",
                              )
                    }
                    hint={t(
                      "Leer für unbekannte Gebühren. Ein hartes Kostenlimit blockiert dann die Nutzung.",
                      "Leave empty for unknown fees. A hard cost limit will then block generation.",
                    )}
                  >
                    <input
                      type="number"
                      min="0"
                      max="1000000"
                      step="any"
                      value={d.unitPrice ?? ""}
                      onChange={(e) =>
                        set({
                          ...d,
                          unitPrice:
                            e.target.value === ""
                              ? null
                              : e.target.valueAsNumber,
                        })
                      }
                    />
                  </Field>
                )}
                {editing === "realtime" && (
                  <Field
                    label={t(
                      "Modell-ID der Transkription",
                      "Transcription model ID",
                    )}
                  >
                    <input
                      required
                      value={d.transcriptionModel || ""}
                      onChange={(e) =>
                        set({ ...d, transcriptionModel: e.target.value })
                      }
                    />
                  </Field>
                )}
                {["tts", "realtime"].includes(editing) && (
                  <Field label={t("Stimme", "Voice")}>
                    <input
                      required
                      value={d.voice || ""}
                      onChange={(e) => set({ ...d, voice: e.target.value })}
                    />
                  </Field>
                )}
              </>
            )}
            <button className="primary">{t("Speichern", "Save")}</button>
          </form>
        </Modal>
      )}
    </>
  );
}

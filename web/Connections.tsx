import { useState, useEffect, useRef, type FormEvent } from "react";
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
  Gauge,
  CloudOff,
  Settings2,
  Mic,
  Cpu,
} from "lucide-react";
import {
  type Obj,
  type Item,
  good,
  lang,
  t,
  date,
  region,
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
import {
  ProfileLimits,
  useProfilePreview,
  Capacity,
  TestModel,
  RemoveProvider,
  spendLabel,
} from "./ProviderControls";
import { BoundEditor, ModelEvidence } from "./ModelEvidence";
import { earlierProbe, modelBlock, modelStatus } from "./modelReadiness";
import { displayError } from "./errorMessages";
import { useHub } from "./state";
import { ProviderSetup } from "./ProviderSetup";
import { LocalSpeech } from "./LocalSpeech";
import {
  initialModelKind,
  localModelId,
  localModelUrl,
} from "./connectionImport";
import {
  localSpeech,
  speechURL,
  whisperURL,
  recognizer,
  speechTargets,
} from "./speechProbe";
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
        )}{" "}
        {t(
          "Ein gemeinsames Kostenlimit gilt je Zeitraum für eine Währung. Mit der ersten kostenpflichtigen Buchung steht die Währung fest. Kostenlose Aufträge bleiben möglich.",
          "One currency applies to each shared spending window. The first paid reservation sets the currency. Free jobs remain available.",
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
function ProviderRoutes({ routes }: { routes: Obj }) {
  return (
    <code className="route">
      {routes.models}
      <br />
      {routes.chatOnce && (
        <>
          {routes.chatOnce}
          <br />
        </>
      )}
      {routes.stt && routes.tts ? (
        <>
          {routes.stt}
          <br />
          {routes.tts}
        </>
      ) : (
        routes.chat
      )}
    </code>
  );
}

function textPreset(user: string) {
  return {
    textPreset: true,
    name: t("Qwen3 lokal", "Local Qwen3"),
    meta: {
      url: localModelUrl,
      environment: "Docker Compose",
      protocol: "chat",
      internal: true,
      approved: false,
      forwarding: false,
      allowedModels: [localModelId],
      restricted: true,
      allowedUsers: [user],
      timeout: 600,
      idle: 180,
      autoServices: false,
    },
  };
}

function speechPreset(whisper = false) {
  const url = whisper ? whisperURL : speechURL;
  return {
    speechPreset: true,
    name: whisper ? "Chatbob Whisper" : t("Chatbob Sprache", "Chatbob speech"),
    meta: {
      url,
      environment: "Docker Compose",
      protocol: "chat",
      internal: true,
      approved: false,
      forwarding: false,
      allowedModels: [recognizer(url)!.id, "espeak-ng"],
      autoServices: true,
    },
  };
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
  after: (saved: Obj, discover: boolean) => void;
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
  const f = (k: string, v: any) =>
    set((old) => ({
      ...old,
      [k]: v,
      ...(["url", "protocol", "forwarding", "routes", "ca"].includes(k)
        ? { approved: false }
        : {}),
    }));
  const textSetup = !personal && o?.textPreset === true;
  const [guided, guide] = useState(
    !personal && (o?.speechPreset === true || textSetup),
  );
  const engine = recognizer(d.url);
  const usesSpeech = !personal && !!engine && d.internal && !d.forwarding;
  const audience = (items: Obj[], ids: string[] = []) => [
    ...items,
    ...ids
      .filter((id) => !items.some((row) => row.id === id))
      .map((id) => ({
        id,
        name: t("Entfernt · Zugang gesperrt", "Removed · access blocked"),
      })),
  ];
  const [routes, display] = useState<Obj>(),
    [discover, setDiscover] = useState(true),
    [error, err] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    display(undefined);
    const timer = setTimeout(() => {
      if (!guided && d.url)
        call(
          "connections/preview",
          "POST",
          {
            name: "Preview",
            url: d.url,
            protocol: d.protocol,
            routes: d.routes,
          },
          request.signal,
        )
          .then((v) => {
            if (!request.signal.aborted) display(v);
          })
          .catch(() => {
            if (!request.signal.aborted) display(undefined);
          });
    }, 250);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [d.url, d.protocol, d.routes, guided]);
  const approveInternal = (
    <>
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
    </>
  );
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || (guided && (!d.approved || !admin?.internal))) return;
    if (
      !personal &&
      o?.id &&
      (o.meta.restricted ||
        o.meta.allowedGroups?.length ||
        o.meta.allowedUsers?.length) &&
      !d.restricted &&
      !d.allowedGroups?.length &&
      !d.allowedUsers?.length &&
      !confirm(
        t(
          "Damit entfällt die letzte Zugangsbeschränkung der Verbindung. Alle mit passenden Modell- oder Dienstrechten können dieses Ziel nutzen. Fortfahren?",
          "This removes the last connection restriction. Everyone with matching model or service permissions may use this destination. Continue?",
        ),
      )
    )
      return;
    wait(true);
    err("");
    try {
      const r = await put("connections/" + (o?.id || "new"), {
        ...d,
        expectedRev: o?.id ? o.rev : undefined,
      });
      await invalidate("connections", "catalog", "admin/state");
      // Saving returns the id and revision only. Keep the two initialization
      // decisions without passing credentials or the form to the probe.
      after(
        {
          ...r,
          speechOnly: usesSpeech && d.protocol === "chat",
          bundledText:
            textSetup &&
            d.url === localModelUrl &&
            d.internal &&
            !d.forwarding &&
            d.protocol === "chat",
        },
        !!(discover && d.active && r.canProbe !== false),
      );
    } catch (x) {
      err((x as Error).message);
    } finally {
      wait(false);
    }
  }
  if (guided)
    return (
      <Modal
        title={
          textSetup
            ? t("Lokales Textmodell", "Local text model")
            : d.url === whisperURL
              ? t("Lokale Sprache mit Whisper", "Local speech with Whisper")
              : t("Lokale Sprache", "Local speech")
        }
        close={close}
      >
        <form className="stack" onSubmit={save}>
          {textSetup ? (
            <>
              <p>
                {t(
                  "Qwen3 4B läuft im optionalen CPU-Dienst der Vorschau. Die Prüfung ruft seine Modellliste ab und sendet keine Chatnachricht.",
                  "Qwen3 4B runs in the optional CPU service of the preview. The check requests its model list without sending a chat message.",
                )}
              </p>
              <div className="stack tight block">
                <strong>
                  {t("Internes Netzwerkziel", "Internal network destination")}
                </strong>
                <code>{localModelUrl}</code>
                <small>
                  {t(
                    "8.192 Tokens Kontext · bis zu 1.024 Ausgabetokens · 10 Minuten je Auftrag",
                    "8,192 context tokens · up to 1,024 output tokens · 10 minutes per request",
                  )}
                </small>
                {approveInternal}
              </div>
              <small>
                {t(
                  "Zunächst kannst nur du dieses Modell nutzen. Über „Erweitert“ kannst du die Verbindung für weitere Konten oder Gruppen freigeben.",
                  "Only you can use this model at first. Use Advanced to allow other accounts or groups to use the connection.",
                )}
              </small>
            </>
          ) : (
            <>
              <p>
                {t(
                  "Starte zuerst den Sprachdienst in Docker Compose. Für Chatantworten brauchst du zusätzlich ein Textmodell.",
                  "Start the Docker Compose speech service first. Chat replies also require a text model.",
                )}
              </p>
              <div className="stack tight">
                {(["stt", "tts"] as const).map((kind) => (
                  <div key={kind}>
                    <strong>{serviceLabels()[kind]}</strong>
                    <div>
                      {admin?.services?.[kind]
                        ? t(
                            "Bestehende Zuordnung bleibt erhalten",
                            "Existing assignment will be kept",
                          )
                        : kind === "stt"
                          ? engine?.name + " · " + engine?.id
                          : "eSpeak NG · espeak-ng"}
                    </div>
                  </div>
                ))}
              </div>
              <div className="stack tight block">
                <strong>
                  {t("Internes Netzwerkziel", "Internal network destination")}
                </strong>
                <code>{d.url}</code>
                <small>
                  {t(
                    "Chatbob ruft nur die Modellliste ab und belegt freie Sprachdienste. Die Prüfung sendet keine Aufnahme und keinen API-Schlüssel.",
                    "Chatbob requests the model list and fills unused speech services. The check sends no recording or API key.",
                  )}
                </small>
                {approveInternal}
              </div>
              <small>
                {t(
                  "Konten mit Sprachrechten können zugeordnete Dienste nutzen. Für einzelne Konten oder Gruppen öffne die erweiterten Einstellungen.",
                  "Anyone with speech permissions can use assigned services. Use advanced settings to restrict accounts or groups.",
                )}
              </small>
            </>
          )}
          {error && <Issue error={error} />}
          <div className="formbuttons">
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => {
                f("approved", false);
                guide(false);
              }}
            >
              {t("Erweitert", "Advanced")}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={busy || !admin?.internal || !d.approved}
            >
              {t("Speichern und prüfen", "Save and check")}
            </button>
          </div>
        </form>
      </Modal>
    );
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
      <form className="stack" autoComplete="off" onSubmit={save}>
        {usesSpeech && (
          <small>
            {engine?.name}
            {t(
              " erkennt Sprache, eSpeak NG liest vor. Die automatische Zuordnung ergänzt nur freie Dienste. Für Chatantworten brauchst du zusätzlich ein Textmodell.",
              " transcribes speech and eSpeak NG reads text aloud. Automatic assignment only fills unused services. Chat replies also require a text model.",
            )}
          </small>
        )}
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
        {routes && <ProviderRoutes routes={routes} />}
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
                {approveInternal}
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
              hint={t(
                "models, chat, chatOnce (Einzelantwort), stt, tts, embedding, rerank, image",
                "models, chat, chatOnce (single response), stt, tts, embedding, rerank, image",
              )}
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
                  items={audience(admin?.groups || [], d.allowedGroups)}
                  value={d.allowedGroups || []}
                  change={(v) => f("allowedGroups", v)}
                />
                <Multi
                  items={audience(admin?.users || [], d.allowedUsers)}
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
          <>
            <CheckBox
              label={t("Verbindung aktivieren", "Enable connection")}
              value={d.active}
              onChange={(v) => f("active", v)}
            />
            {d.active && (
              <CheckBox
                label={t(
                  "Beim Speichern Modellliste abrufen und gemeldete Chatmodelle hinzufügen",
                  "Fetch the model list and add reported chat models when saving",
                )}
                value={discover}
                onChange={setDiscover}
              />
            )}
            <small>
              {d.active && discover
                ? t(
                    "Bei freigegebenem Ziel erfolgt eine Listenanfrage mit deinen Zugangsdaten. Die Antwortprobe startest du separat.",
                    "If access is allowed, one list request uses your credentials. Start the response check separately.",
                  )
                : t(
                    "Die Adresse wird geprüft. Es erfolgt kein Listenabruf. Du kannst Modell-IDs manuell eintragen.",
                    "The address is checked. No model list is requested. Enter model IDs manually as needed.",
                  )}
            </small>
          </>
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
          <button
            disabled={busy || (usesSpeech && (!admin?.internal || !d.approved))}
            className="primary"
          >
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
    connectionRev: co.rev,
  });
  const [error, err] = useState("");
  const change = (patch: Obj) => set((prev: Obj) => ({ ...prev, ...patch }));
  const update = (k: string, v: any) => change({ [k]: v });
  const preview = useProfilePreview(d, o.rev);
  const offered: string[] | undefined = preview?.value?.offeredParams?.filter(
    (key: string) =>
      (key !== "reasoning_effort" ||
        d.caps?.reasoning?.state !== "unsupported") &&
      (key !== "response_format" ||
        d.caps?.structured?.state !== "unsupported"),
  );
  const inactive = Object.keys(o.meta?.params || {}).filter(
    (key) => key in d.params && offered && !offered.includes(key),
  );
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
              const r = await put("models/" + (o.id || "new"), {
                ...d,
                expectedRev: o.id ? o.rev : undefined,
              });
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
            exact: t("Modell-ID", "Model ID"),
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
        <ProfileLimits draft={d} preview={preview} />
        <BoundEditor
          draft={d}
          evidence={preview?.value}
          chat={co.meta.protocol === "chat"}
          change={change}
        />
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
            <ModelEvidence
              draft={d}
              labels={capNames()}
              evidence={preview?.value}
              change={change}
            />
            <JsonField
              label={t(
                "Freigegebene Parameter mit Standardwerten",
                "Allowed parameters with defaults",
              )}
              value={d.params || {}}
              update={(v) => update("params", v)}
              hint={
                t(
                  "Nicht gesetzt übernimmt den Anbieterstandard, 0 ist ein eigener Wert.",
                  "Unset uses the provider default. Zero is an explicit value.",
                ) +
                " " +
                (offered?.join(", ") ||
                  (preview?.value
                    ? t(
                        "Keine optionalen Parameter freigegeben.",
                        "No optional parameters enabled.",
                      )
                    : ""))
              }
            />
            {inactive.length > 0 && (
              <small className="providerAdvisory">
                {t(
                  "Gespeichert, aber derzeit nicht übermittelt. Bei erneuter Unterstützung gelten diese Vorgaben wieder.",
                  "Saved but currently omitted. These defaults will apply again if support returns.",
                )}{" "}
                {inactive.join(", ")}
              </small>
            )}
            <div className="cols">
              {Object.entries({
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
                    min={0}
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
                value={d.currency ?? "EUR"}
                required
                pattern="[A-Z]{3}"
                maxLength={3}
                onChange={(e) =>
                  update("currency", e.target.value.toUpperCase())
                }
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
      ? t("Kontext ", "Context ") + m.context.toLocaleString(region)
      : "",
    m.input ? t("Eingabe ", "Input ") + m.input.toLocaleString(region) : "",
    m.output ? t("Ausgabe ", "Output ") + m.output.toLocaleString(region) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function Connections({
  personal = false,
  admin,
  setup = false,
  permissions,
}: {
  personal?: boolean;
  admin?: Obj;
  setup?: boolean;
  permissions?: () => void;
}) {
  const h = useHub(),
    query = useData<Obj>("connections"),
    [editing, edit] = useState<Obj>(),
    [selected, pick] = useState<string>(),
    [adding, add] = useState<Obj>(),
    [looking, setLooking] = useState(false),
    [usage, inspect] = useState<{ path: string; name: string }>(),
    occupied = useRef(false),
    [removing, remove] = useState<{
      path: string;
      name: string;
      revision: number;
    }>(),
    [report, set] = useState<Obj>(),
    [term, search] = useState(""),
    [probing, probe] = useState<Obj>();
  const items = (query.data?.items || []).filter(
    (o: Obj) => !!o.meta.personal === personal,
  ) as Obj[];
  const co = items.find((c) => c.id === selected);
  const speechOnly = co && localSpeech(co);
  const targets = co && h.can("voice") && speechTargets(co, h.catalog.services);
  async function importChat(
    connection: string,
    exact: string,
    catalogAt: number,
    local = false,
  ) {
    await put("models/new", {
      name: local
        ? t("Qwen3 4B lokal", "Local Qwen3 4B")
        : Array.from(exact).slice(0, 150).join(""),
      exact,
      connection,
      manualLimits: local ? ["context", "output"] : [],
      ...(local ? { context: 8192, output: 1024 } : {}),
      catalogAt,
    });
  }
  async function test(o: Obj, action = "models", model?: Obj, initial = false) {
    if (occupied.current) return;
    occupied.current = true;
    setLooking(true);
    set(undefined);
    try {
      const res = await post("connections/" + o.id + "/probe", {
        action,
        exact: model?.meta.exact,
        confirmed: !!model,
        connectionRev: o.rev,
        modelId: model?.id,
        modelRev: model?.rev,
      });
      set({ id: o.id, ...res });
      probe(undefined);
      if (initial && res.ok && !o.speechOnly) {
        const bundled = !!(admin?.bundledText && o.bundledText);
        let count = 0;
        for (const m of res.models) {
          const kind = initialModelKind(m, bundled);
          if (!kind) continue;
          await importChat(o.id, m.id, res.at, kind === "bundled");
          if (++count === 32) break;
        }
      }
    } finally {
      try {
        await invalidate("connections", "catalog", "admin/state");
      } finally {
        occupied.current = false;
        setLooking(false);
      }
    }
  }
  const clear = () => {
    set(undefined);
    probe(undefined);
    add(undefined);
  };
  function startTest(id: string) {
    if (!co || !co.meta.active || co.canProbe === false) return;
    const target = co.models.find((m: Obj) => m.id === id);
    if (
      !target?.meta.active ||
      modelBlock(target.meta) ||
      !h.catalog.models.some(
        (m) =>
          m.id === id &&
          m.rev === target.rev &&
          m.connection === co.id &&
          m.connectionRev === co.rev,
      )
    )
      return;
    if (h.fresh() === false) return;
    h.choose([id]);
    h.insert(t("Wie viel ist 2 + 3?", "What is 2 + 3?"));
  }
  async function disable(path: string, revision: number) {
    await post(path + "/disable", { revision });
    clear();
    await invalidate("connections", "catalog", "admin/state", "boot");
  }
  if (query.error) return <Issue error={query.error} retry={query.refetch} />;
  if (!query.data) return <Busy />;
  return (
    <div className="stack wide">
      {!personal && permissions && (
        <ProviderSetup
          initial={setup}
          items={items.filter((o) => !localSpeech(o) || o.models.length)}
          groups={admin?.groups || []}
          selected={selected}
          busy={looking}
          select={(id) => {
            pick(id);
            search("");
            clear();
          }}
          create={() => edit({})}
          add={() => add({})}
          test={probe}
          share={add}
          permissions={permissions}
          start={startTest}
        />
      )}
      <div className="formbar">
        <Find
          value={term}
          onChange={search}
          placeholder={t("Verbindungen durchsuchen", "Search connections")}
        />
        <div className="row wrap">
          {!personal &&
            admin?.bundledText &&
            !items.some((o) => o.meta.url === localModelUrl) && (
              <button type="button" onClick={() => edit(textPreset(h.user.id))}>
                <Cpu />
                {t("Lokales Textmodell", "Local text model")}
              </button>
            )}
          {!personal &&
            admin &&
            !items.some((o) => o.meta.url === speechURL) && (
              <button type="button" onClick={() => edit(speechPreset())}>
                <Mic />
                {t("Lokale Sprache", "Local speech")}
              </button>
            )}
          {!personal &&
            admin?.bundledWhisper &&
            !items.some((o) => o.meta.url === whisperURL) && (
              <button type="button" onClick={() => edit(speechPreset(true))}>
                <Mic />
                {t("Lokale Sprache mit Whisper", "Local speech with Whisper")}
              </button>
            )}
          <button className="primary" onClick={() => edit({})}>
            <Plus />
            {t("Verbindung", "Connection")}
          </button>
        </div>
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
                      {o.models.length === 1
                        ? t("Modell", "model")
                        : t("Modelle", "models")}{" "}
                      ·{" "}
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
                <span
                  className={
                    "tag " +
                    (o.meta.active && o.canProbe !== false && latest?.ok
                      ? "ok"
                      : "")
                  }
                >
                  {!o.meta.active
                    ? t("Inaktiv", "Disabled")
                    : o.canProbe === false
                      ? t("Gesperrt", "Blocked")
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
                      icon: Gauge,
                      label: t(
                        "Verbrauch und Warteschlange",
                        "Usage and queue",
                      ),
                      click: () =>
                        inspect({ path: "connections/" + o.id, name: o.name }),
                    },
                    {
                      icon: Power,
                      label: o.meta.active
                        ? t("Deaktivieren", "Disable")
                        : t("Aktivieren", "Enable"),
                      click: async () => {
                        if (o.meta.active)
                          return disable("connections/" + o.id, o.rev);
                        await put("connections/" + o.id, {
                          expectedRev: o.rev,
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
                      click: () =>
                        remove({
                          path: "connections/" + o.id,
                          name: o.name,
                          revision: o.rev,
                        }),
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
              <Action
                disabled={looking || !co.meta.active || co.canProbe === false}
                onRun={() => test(co)}
              >
                <RefreshCw />
                {t("Modellliste prüfen", "Check model list")}
              </Action>
              {targets && (
                <LocalSpeech key={co.id + ":" + co.rev} targets={targets} />
              )}
              {!speechOnly && (
                <button onClick={() => add({})}>
                  <Plus />
                  {t("Modell hinzufügen", "Add model")}
                </button>
              )}
            </div>
          </div>
          <ProviderRoutes routes={co.effective} />
          {speechOnly &&
            !targets &&
            co.meta.active &&
            co.canProbe &&
            h.can("voice") && (
              <small>
                {t(
                  "Für eine gemeinsame Hörprobe ordne unter Dienste beide Modelle dieser Verbindung zu. Bestehende Ziele bleiben erhalten.",
                  "For a combined test, assign both models to this connection under Services. Existing assignments are kept.",
                )}{" "}
                {recognizer(co.meta.url)?.id} · espeak-ng
              </small>
            )}
          {co.meta.active && co.canProbe === false && (
            <small>
              {t(
                "Für dieses Konto ist die Verbindung nicht freigegeben. Prüfe Zielrichtlinie, Gruppen und Kontofreigabe.",
                "This account cannot use the connection. Check the destination policy, groups and account permissions.",
              )}
            </small>
          )}
          {co.meta.tests?.models?.ok === false &&
            !speechOnly &&
            co.meta.active &&
            co.canProbe !== false && (
              <small>
                {t(
                  "Eine gesperrte Listenroute schließt Chat nicht aus. Füge eine bekannte Modell-ID manuell hinzu und prüfe die Antwort.",
                  "Chat may still work when discovery is blocked. Add a known model ID manually and check the response.",
                )}
              </small>
            )}
          {Object.entries(co.meta.tests || {}).map(([k, v]: [string, any]) => (
            <div key={k} className="row wrap caption">
              <b>
                {k === "models"
                  ? t("Modellliste", "Model list")
                  : k === "cancel"
                    ? t("Abbruch am Client", "Client cancellation")
                    : k === "stream"
                      ? "Streaming"
                      : "Chat"}
              </b>{" "}
              {v.exact && v.exact + " · "}
              {date(v.at)} · {v.ms} ms ·{" "}
              {v.ok ? "OK" : displayError(v.error || "", lang)}
              {v.outputField && <code>{v.outputField}</code>}
              {earlierProbe(
                v,
                co.models.find((m: Obj) => m.meta.exact === v.exact),
              ) && (
                <span>
                  {t(
                    "Älteres Profil · erneut prüfen",
                    "Earlier profile · test again",
                  )}
                </span>
              )}
              {v.supportCode && (
                <span>
                  {t("Supportcode", "Support code")} ·{" "}
                  <code>{v.supportCode}</code>
                </span>
              )}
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
          {report?.id === co.id &&
            report?.ok &&
            report.assigned &&
            Object.keys(report.assigned).length > 0 && (
              <small role="status">
                {t("Unter Dienste zugeordnet", "Assigned under Services")} ·{" "}
                {Object.entries(report.assigned)
                  .map(
                    ([kind, model]) =>
                      ((serviceLabels() as Obj)[kind] || kind) +
                      " (" +
                      model +
                      ")",
                  )
                  .join(", ")}
              </small>
            )}
          {report?.id === co.id &&
            report?.ok &&
            speechOnly &&
            report.models &&
            ["stt", "tts"].some(
              (kind) =>
                !report.models.some(
                  (m: Obj) => m.kind === kind && !m.kindConflict,
                ),
            ) && (
              <small>
                {t(
                  "Die Modellliste weist die Sprachdienste nicht eindeutig aus. Prüfe Erkennung und Ausgabe unter Dienste und aktualisiere bei Bedarf das Sprachimage.",
                  "The model list does not identify both speech services. Check recognition and playback under Services and update the speech image if needed.",
                )}
              </small>
            )}
          {report?.id === co.id && report?.usage && (
            <small>
              {report.usage.sent === false
                ? t(
                    "Nicht gesendet, keine Buchung",
                    "Not sent, no charge recorded",
                  )
                : report.usage.measured
                  ? t("Gemessen", "Measured")
                  : t("Geschätzt", "Estimated")}{" "}
              · {spendLabel(report.usage)}
            </small>
          )}
          {report?.id === co.id && report?.failure && (
            <small>
              {report.failure === "ProviderAuth"
                ? t(
                    "Anmeldung und Schlüssel unter Bearbeiten prüfen. Nach einem Schlüsselwechsel die Vorschau neu öffnen.",
                    "Check authentication and credentials under Edit. Reopen the preview after rotating a key.",
                  )
                : report.failure === "ProviderBusy"
                  ? t(
                      "Das Zeitfenster des Anbieters abwarten. Die Probe wird nicht automatisch wiederholt.",
                      "Wait for the provider’s rate window to reset. The check is not retried automatically.",
                    )
                  : report.usage?.sent
                    ? t(
                        "Die Anfrage kann bereits Kosten verursacht haben. Vor einer erneuten Probe den Anbieterstatus prüfen.",
                        "The request may already have incurred charges. Check provider status before repeating it.",
                      )
                    : t(
                        "Ziel, Route und Berechtigungen prüfen. Die Probe wird nicht automatisch wiederholt.",
                        "Check the destination, route and permissions. The check is not retried automatically.",
                      )}
            </small>
          )}
          {co.meta.modelCatalog && (
            <Catalog
              key={co.id + ":" + co.meta.modelCatalog.at}
              co={co}
              disabled={looking}
              onAdd={async (exact) => {
                await importChat(co.id, exact, co.meta.modelCatalog.at);
                await invalidate("connections", "catalog", "admin/state");
              }}
            />
          )}
          <div className="dataList">
            {co.models.map((m: Obj) => (
              <div key={m.id} className="entry">
                <button className="grow" onClick={() => add(m)}>
                  <Boxes />
                  <div className="entryName">
                    <strong>{m.name}</strong>
                    <small>
                      {!m.meta.active && t("Deaktiviert · ", "Disabled · ")}
                      {m.meta.exact} · {limitsLabel(m.meta)}
                      {modelStatus(m.meta) && " · " + modelStatus(m.meta)}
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
                <button
                  className="longButton"
                  disabled={
                    looking ||
                    !co.meta.active ||
                    co.canProbe === false ||
                    !m.meta.active ||
                    !h.catalog.models.some((item) => item.id === m.id)
                  }
                  onClick={() => probe(m)}
                >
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
                      disabled:
                        !co.meta.active ||
                        !m.meta.active ||
                        !!modelBlock(m.meta) ||
                        !h.catalog.models.some((item: Obj) => item.id === m.id),
                      icon: Play,
                      click: () => startTest(m.id),
                    },
                    ...(m.meta.active
                      ? [
                          {
                            label: t("Deaktivieren", "Disable"),
                            icon: Power,
                            click: () => disable("models/" + m.id, m.rev),
                          },
                        ]
                      : []),
                    {
                      icon: Gauge,
                      label: t(
                        "Verbrauch und Warteschlange",
                        "Usage and queue",
                      ),
                      click: () =>
                        inspect({ path: "models/" + m.id, name: m.name }),
                    },
                    {
                      label: t("Modell entfernen", "Remove model"),
                      icon: Trash2,
                      danger: true,
                      click: () =>
                        remove({
                          path: "models/" + m.id,
                          name: m.name,
                          revision: m.rev,
                        }),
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
          after={(saved, discover) => {
            pick(saved.id);
            edit(undefined);
            clear();
            if (!editing.id && discover)
              run(() => test(saved, "models", undefined, true));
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
        <TestModel
          co={co}
          model={probing}
          busy={looking}
          close={() => probe(undefined)}
          test={(action) => test(co, action, probing)}
        />
      )}
      {usage && <Capacity entry={usage} close={() => inspect(undefined)} />}
      {removing && (
        <RemoveProvider
          entry={removing}
          close={() => remove(undefined)}
          labels={serviceLabels()}
        />
      )}
    </div>
  );
}

function Catalog({
  co,
  onAdd,
  disabled,
}: {
  co: Obj;
  onAdd: (id: string) => Promise<void>;
  disabled: boolean;
}) {
  const [term, filter] = useState(""),
    [max, show] = useState(40);
  const cache = co.meta.modelCatalog;
  const labels = serviceLabels() as Obj;
  const kind = (k: string) =>
    labels[k] ||
    (k === "chat" ? "Chat" : k === "unknown" ? t("Unbekannt", "Unknown") : k);
  const entries: Obj[] = cache.models;
  const imported = new Set(co.models.map((m: Obj) => m.meta.exact));
  const results = entries.filter((row) =>
    [row.id, kind(row.kind), row.kind]
      .join(" ")
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  return (
    <section
      className="stack tight providerCatalog"
      aria-label={t("Gespeicherte Modellliste", "Saved catalogue")}
    >
      <div className="row wrap">
        <b>
          {t("Modellliste", "Model list")} · {entries.length}
        </b>
        <small>
          {cache.source === "offline"
            ? t("Importiert", "Imported")
            : t("Abgerufen", "Fetched")}{" "}
          · {date(cache.at)}
        </small>
      </div>
      <small>
        {t(
          "Die Liste bestätigt keine Chatfunktion. Fehlende Modelle kannst du über ihre exakte ID hinzufügen.",
          "A listing does not verify chat. You can add missing models using their exact ID.",
        )}
      </small>
      {entries.length > 0 && (
        <Find
          value={term}
          onChange={(value) => {
            filter(value);
            show(40);
          }}
          placeholder={t("Modell-ID oder Typ suchen", "Find model ID or type")}
        />
      )}
      {results.length === 0 ? (
        <small>{t("Keine passenden Einträge.", "No matching entries.")}</small>
      ) : (
        <div className="choiceList">
          {results.slice(0, max).map((m) => (
            <div key={m.id} className="entry">
              <span className="entryName">
                <strong>{m.id}</strong>
                <small>
                  {[
                    kind(m.kind),
                    limitsLabel(m),
                    m.kindConflict &&
                      t(
                        "Widersprüchliche Angaben · einzeln prüfen",
                        "Conflicting information · review individually",
                      ),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              {imported.has(m.id) ? (
                <Check aria-label={t("Übernommen", "Added")} />
              ) : (
                ["chat", "unknown"].includes(m.kind) && (
                  <Action disabled={disabled} onRun={() => onAdd(m.id)}>
                    <Plus />
                    {t("Übernehmen", "Add")}
                  </Action>
                )
              )}
            </div>
          ))}
          {results.length > max && (
            <button type="button" onClick={() => show((n) => n + 40)}>
              {t("Weitere anzeigen", "Show more")} · {max}/{results.length}
            </button>
          )}
        </div>
      )}
    </section>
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

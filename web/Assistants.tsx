import { lazy, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Bot,
  Copy,
  Download,
  FileText,
  History,
  Lightbulb,
  LockKeyhole,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Share2,
  ShieldCheck,
  Square,
  Wrench,
  X,
} from "lucide-react";
import { flushSync } from "react-dom";
import {
  type Item,
  type List,
  type Obj,
  type Ref,
  type Chat,
  call,
  date,
  del,
  good,
  id,
  invalidate,
  patch,
  post,
  region,
  save,
  t,
  useData,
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
  Icon,
  Issue,
  Modal,
} from "./ui";
import { itemOptions } from "./Workspace";
import {
  canFill,
  CopySummary,
  FillCopy,
  FromDocument,
} from "./AssistantDocuments";
import {
  previewTemplate,
  templateFields,
  type Settings,
} from "./templateFields";
import "./assistants.css";

type Status = {
  owner: boolean;
  rev: number;
  published: boolean;
  problem?: string;
  issues?: { kind: string; number: number; reason: string }[];
  files: Ref[];
  tools: Obj[];
  local: boolean;
  trial?: TrialInfo;
};
type TrialInfo = {
  id: string;
  stamp: string;
  expires: number;
  busy: boolean;
  ready: boolean;
  target: { model: string };
};
type EditorProps = { d: Obj };
const route = (o: Item, action: string) => "assistants/" + o.id + "/" + action;
const statusPath = (o: Item) =>
  route(o, "status") +
  (o.releaseId == null ? "" : "?release=" + encodeURIComponent(o.releaseId));
const ExtensionDirectory = lazy(() => import("./ExtensionDirectory"));
const published = (o?: Item) =>
  !!(o?.id && !o.meta.draft && o.meta.verifiedRevision === o.rev);
const icons = {
  bot: Bot,
  book: BookOpen,
  light: Lightbulb,
  chat: MessageSquare,
  write: Pencil,
  tools: Wrench,
};

function AssistantIcon({ name }: { name: string }) {
  const Symbol = icons[name as keyof typeof icons] || Bot;
  return <Symbol />;
}

function DependencyIssue({ state }: { state: Status }) {
  if (!state.issues?.length)
    return state.problem ? <Issue error={state.problem} /> : null;
  const labels: Record<string, string> = {
    file: t("Referenzdatei", "Reference file"),
    tool: t("Werkzeug", "Tool"),
    model: t("Modellprofil", "Model profile"),
  };
  return (
    <section className="studioIssues stack tight" role="alert">
      <strong>{t("Vor der Verwendung prüfen", "Check before use")}</strong>
      <ul>
        {state.issues.map((i) => (
          <li key={i.kind + i.number}>
            {labels[i.kind]}
            {i.kind !== "model" ? " " + i.number : ""} · {i.reason}
          </li>
        ))}
      </ul>
      <small>
        {state.owner
          ? t(
              "Aktuelle Versionen wählen oder fehlende Verweise entfernen. Persönliche Zugänge unter Werkzeuge verbinden.",
              "Select current versions or remove missing references. Connect personal accounts under Tools.",
            )
          : t(
              "Bitte um Freigabe der benötigten Quellen und verbinde persönliche Zugänge unter Werkzeuge.",
              "Request access to the required sources and connect personal accounts under Tools.",
            )}
      </small>
    </section>
  );
}

function TestPanel({
  o,
  dirty,
  changed,
  busyChange,
}: {
  o: Item;
  dirty: boolean;
  changed: (next: Item) => void;
  busyChange: (busy: boolean) => void;
}) {
  const h = useHub();
  const [state, setState] = useState<Status>(),
    [history, show] = useState<Chat>();
  const [error, setError] = useState<unknown>(),
    [pending, wait] = useState(false),
    [review, agree] = useState(false);
  const [text, change] = useState(""),
    [model, choose] = useState(o.meta.model || h.model);
  const [plan, approve] = useState<{ body: Obj; data: Obj }>(),
    [tick, refresh] = useState(0);
  const mounted = useRef(false),
    running = useRef(false),
    timeline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number;
    async function load() {
      try {
        const s = await call<Status>(
          route(o, "status"),
          "GET",
          undefined,
          ctrl.signal,
        );
        if (s.rev !== o.rev)
          throw new Error(
            t(
              "Version geändert · Editor erneut öffnen",
              "Version changed · reopen the editor",
            ),
          );
        const chat = s.trial
          ? await call<Chat>(
              "chats/" + s.trial.id,
              "GET",
              undefined,
              ctrl.signal,
            )
          : undefined;
        if (ctrl.signal.aborted) return;
        if (s.trial) choose(s.trial.target.model);
        setState(s);
        show(chat);
        busyChange(!!s.trial?.busy);
        if (s.trial?.busy) timer = window.setTimeout(load, 450);
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setError(e);
          busyChange(false);
        }
      }
    }
    void load();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [o.id, o.rev, tick]);
  useEffect(() => {
    if (timeline.current)
      timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [history]);
  useEffect(() => {
    agree(false);
  }, [state?.trial?.stamp]);
  useEffect(() => {
    if (dirty) {
      approve(undefined);
      agree(false);
    }
  }, [dirty]);
  function act(fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    wait(true);
    setError(undefined);
    void fn()
      .catch((e) => {
        if (mounted.current) setError(e);
      })
      .finally(() => {
        running.current = false;
        if (mounted.current) wait(false);
      });
  }
  const trial = state?.trial,
    active = history?.messages.find(
      (m) => m.state === "running" || m.state === "waiting",
    );
  const models = h.catalog.models.filter(
    (m) => !(state?.local || o.local) || !m.external,
  );
  const target = plan?.data.targets[0];
  const unavailable = !!(
    dirty ||
    pending ||
    trial?.busy ||
    active ||
    !state ||
    state.problem ||
    !o.meta.instructions?.trim()
  );
  async function prepare() {
    if (unavailable || !text.trim() || !model) return;
    const trial = await post<TrialInfo>(route(o, "trial"), {
      rev: o.rev,
      model,
    });
    if (!mounted.current) return;
    const body = {
      request: id(),
      chat: trial.id,
      parent: history?.meta.leaf || null,
      temporary: true,
      assistant: o.id,
      assistantRevision: o.rev,
      models: [model],
      text: text.trim(),
      local: !!(state?.local || o.local),
      web: "off",
      mode: "auto",
      noPersonal: true,
      continueFiles: false,
    };
    refresh((v) => v + 1);
    const data = await post("plan", body);
    if (mounted.current) approve({ body, data });
  }
  async function send() {
    if (!plan || unavailable) return;
    await post("send", { ...plan.body, approval: plan.data.approval });
    if (!mounted.current) return;
    approve(undefined);
    change("");
    agree(false);
    busyChange(true);
    refresh((v) => v + 1);
  }
  async function discard() {
    if (!trial) return;
    await del(route(o, "trial") + "?rev=" + o.rev + "&ifMatch=" + trial.stamp);
    approve(undefined);
    setState(undefined);
    show(undefined);
    agree(false);
    refresh((v) => v + 1);
  }
  async function release() {
    const next = await post<Item>(route(o, "publish"), {
      rev: o.rev,
      reviewed: review,
      trialStamp: trial?.stamp,
    });
    await invalidate("items", "assistants");
    if (mounted.current) changed(next);
  }
  return (
    <aside className="studioTrial stack tight">
      <div className="spread">
        <h3 className="row">
          <LockKeyhole />
          {t("Privates Testgespräch", "Private test chat")}
        </h3>
        {trial && (
          <Icon
            label={t("Test zurücksetzen", "Reset test")}
            disabled={pending || !!trial.busy}
            onClick={() => act(discard)}
          >
            <RotateCcw />
          </Icon>
        )}
      </div>
      <small>
        {t(
          "Nur Text mit diesem Modellprofil. Persönliche Anweisungen, Erinnerungen, Websuche und Aktionen bleiben aus.",
          "Text only, using this model profile. Personal instructions, memory, web search and actions are off.",
        )}{" "}
        {trial
          ? t("Läuft ab", "Expires") + " " + date(trial.expires)
          : t(
              "Speicherdauer bis zu einer Stunde.",
              "Retained for up to one hour.",
            )}
      </small>
      {dirty ? (
        <p className="caption accent">
          {t(
            "Änderungen vor dem Test speichern.",
            "Save changes before testing.",
          )}
        </p>
      ) : !o.meta.instructions?.trim() ? (
        <p className="caption">
          {t("Ergänze zuerst die Anweisungen.", "Add instructions first.")}
        </p>
      ) : null}
      {state?.problem && <DependencyIssue state={state} />}
      {!!error && (
        <Issue
          error={error}
          retry={() => {
            setError(undefined);
            refresh((v) => v + 1);
          }}
        />
      )}
      <Field label={t("Testmodell", "Test model")}>
        <select
          value={model}
          disabled={!!(o.meta.model || trial || pending || plan)}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{t("Modell auswählen", "Choose model")}</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} · {m.provider}
            </option>
          ))}
        </select>
      </Field>
      <div
        ref={timeline}
        role="log"
        tabIndex={0}
        aria-label={t("Testverlauf", "Test history")}
        className="studioHistory scroll"
      >
        {!history?.messages.length ? (
          <p className="caption">
            {t(
              "Stelle eine typische Frage und prüfe, ob die Antwort zu den Anweisungen passt.",
              "Ask a representative question and review the answer against these instructions.",
            )}
          </p>
        ) : (
          history.messages.map((m) => (
            <div
              key={m.id}
              className={m.role === "user" ? "studioUser" : "studioReply"}
            >
              <small>{m.role === "user" ? t("Du", "You") : o.name}</small>
              <p dir="auto">
                {m.text ||
                  m.meta.error ||
                  (m.state === "running" || m.state === "waiting"
                    ? t("Antwort läuft …", "Responding…")
                    : t("Test beendet", "Test ended"))}
              </p>
              {m.meta.error && m.text && (
                <small className="danger">{m.meta.error}</small>
              )}
            </div>
          ))
        )}
      </div>
      {active ? (
        <button
          type="button"
          onClick={() =>
            act(async () => {
              await post("messages/" + active.id + "/stop");
              refresh((v) => v + 1);
            })
          }
        >
          <Square />
          {t("Test stoppen", "Stop test")}
        </button>
      ) : plan && target ? (
        <div className="studioConsent stack tight">
          <strong>
            {target.external
              ? t("Externes Ziel", "External destination")
              : t("Interner Dienst", "Internal service")}
          </strong>
          <p>
            {target.model} · {target.provider}
          </p>
          <small className="break">
            {target.target} · {target.exact}
          </small>
          <small>
            {target.budget?.input?.toLocaleString(region)}{" "}
            {t("Eingabetokens", "input tokens")} ·{" "}
            {target.budget?.cost == null
              ? t("Kosten unbekannt", "Cost unknown")
              : new Intl.NumberFormat(region, {
                  style: "currency",
                  currency: target.currency,
                  maximumFractionDigits: 6,
                }).format(target.budget.cost)}
          </small>
          <small>
            {t(
              "Anweisungen, Testverlauf, Frage und angezeigte Wissensquellen werden übertragen.",
              "Instructions, test history, question and listed sources will be sent.",
            )}
          </small>
          {state?.files.map((f) => (
            <small className="break" key={f.id}>
              {f.name} · v{f.rev}
            </small>
          ))}
          <p>{plan.body.text}</p>
          <div className="row wrap end">
            <button
              type="button"
              onClick={() => approve(undefined)}
              disabled={pending}
            >
              {t("Zurück", "Back")}
            </button>
            <button
              className="primary"
              type="button"
              onClick={() => act(send)}
              disabled={unavailable}
            >
              <Send />
              {t("Test senden", "Send test")}
            </button>
          </div>
        </div>
      ) : (
        <>
          {!history?.messages.length && !!o.meta.starters?.length && (
            <div className="studioStarters row wrap">
              {o.meta.starters.map((s: string, i: number) => (
                <button type="button" key={i} onClick={() => change(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <Field label={t("Testfrage", "Test question")}>
            <textarea
              rows={2}
              value={text}
              disabled={pending || !!trial?.busy}
              onChange={(e) => change(e.target.value)}
            />
          </Field>
          <button
            type="button"
            onClick={() => act(prepare)}
            disabled={
              unavailable || !text.trim() || !models.some((m) => m.id === model)
            }
          >
            <ArrowRight />
            {t("Test prüfen", "Review test")}
          </button>
        </>
      )}
      {h.can("share") && !published(o) && (
        <div className="studioRelease stack tight">
          {trial?.ready && !dirty && !plan ? (
            <CheckBox
              value={review}
              onChange={agree}
              label={t(
                "Definition und Antwort geprüft. Veröffentlichen löscht den Testverlauf. Teilen folgt separat.",
                "I reviewed the definition and answer. Publishing deletes this test history. Sharing is separate.",
              )}
            />
          ) : (
            <small>
              {t(
                "Nach einem erfolgreichen Test kannst du diese Version veröffentlichen.",
                "You can publish this version after a successful test.",
              )}
            </small>
          )}
          <button
            type="button"
            className="primary"
            disabled={!review || !trial?.ready || unavailable || !!plan}
            onClick={() => act(release)}
          >
            <ShieldCheck />
            {t("Veröffentlichen", "Publish")}
          </button>
        </div>
      )}
    </aside>
  );
}

function Selection({
  items,
  selected,
  change,
  tools = false,
}: {
  items: Obj[];
  selected: Obj[];
  change: (v: Obj[]) => void;
  tools?: boolean;
}) {
  const [query, search] = useState("");
  const available = items.filter(
    (x) =>
      x.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      !selected.some((f) => f.id === x.id),
  );
  return (
    <div className="stack tight">
      {selected.map((ref) => {
        const item = items.find((r) => r.id === ref.id);
        return (
          <div className="row" key={ref.id}>
            <span className={"grow break" + (!item ? " danger" : "")}>
              {item?.name || t("Zugriff fehlt", "Access missing")}
              {ref.rev ? " · v" + ref.rev : ""}
            </span>
            {item && ref.rev && ref.rev !== item.rev && (
              <button
                type="button"
                className="link"
                onClick={() =>
                  change(
                    selected.map((r) =>
                      r.id === ref.id ? { id: ref.id, rev: item.rev } : r,
                    ),
                  )
                }
              >
                v{item.rev} {t("wählen", "select")}
              </button>
            )}
            <Icon
              label={t("Entfernen", "Remove") + " · " + (item?.name || "–")}
              onClick={() => change(selected.filter((f) => f.id !== ref.id))}
            >
              <X />
            </Icon>
          </div>
        );
      })}
      {items.length > 8 && <Find value={query} onChange={search} />}
      <select
        value=""
        aria-label={
          tools
            ? t("Werkzeug hinzufügen", "Add tool")
            : t("Referenzdatei hinzufügen", "Add reference file")
        }
        onChange={(e) => {
          const item = available.find((r) => r.id === e.target.value);
          if (item) change([...selected, { id: item.id, rev: item.rev }]);
          search("");
        }}
      >
        <option value="">
          {tools
            ? t("Werkzeug hinzufügen", "Add tool")
            : t("Referenzdatei hinzufügen", "Add reference file")}
        </option>
        {available.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} · v{item.rev}
            {item.local ? " · " + t("Nur lokal", "Local only") : ""}
            {tools ? " · " + item.risk : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function defaults(o?: Item, ids: string[] = []) {
  return {
    name: o?.name || "",
    local: !!o?.local,
    meta: { files: ids.map((id) => ({ id })), tools: [], ...o?.meta } as Obj,
  };
}

function StyleFields({
  data,
  change,
}: {
  data: Settings;
  change: (s: Settings) => void;
}) {
  return (
    <>
      <Field label={t("Arbeitsweise", "Mode")}>
        <select
          value={data.mode || "standard"}
          onChange={(e) => change({ ...data, mode: e.target.value })}
        >
          <option value="standard">Standard</option>
          <option value="learn">{t("Lernen", "Learning")}</option>
          <option value="write">{t("Schreiben", "Writing")}</option>
        </select>
      </Field>
      {data.mode === "learn" && (
        <small>
          {t(
            "Rückfragen, abgestufte Hinweise und eine Übung vor der Auflösung.",
            "Follow-up questions, progressive hints and an exercise before the solution.",
          )}
        </small>
      )}
      {data.mode === "write" && (
        <div className="cols">
          {(
            [
              ["tone", t("Ton", "Tone")],
              ["audience", t("Zielgruppe", "Audience")],
              ["length", t("Länge", "Length")],
              ["correction", t("Korrekturen", "Corrections")],
            ] as const
          ).map(([key, label]) => (
            <Field label={label} key={key}>
              <input
                maxLength={360}
                value={data[key] || ""}
                onChange={(e) => change({ ...data, [key]: e.target.value })}
              />
            </Field>
          ))}
        </div>
      )}
    </>
  );
}

export function ResourceEditor({ d }: EditorProps) {
  if (d.name === "template" && d.fromFile) return <FromDocument />;
  return <EditDefinition d={d} />;
}

function EditDefinition({ d }: EditorProps) {
  const h = useHub(),
    assistant = d.name === "assistant";
  const [saved, update] = useState<Item | undefined>(d.o?.id ? d.o : undefined);
  const [form, set] = useState(() => defaults(d.o, d.ids)),
    [locked, lock] = useState(false),
    [saving, saveBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const { meta, name, local } = form;
  const copy = !assistant && meta.fields?.mode === "copy";
  const [copyReady, canSaveCopy] = useState(false);
  const archived = published(saved),
    dirty = !saved || JSON.stringify(defaults(saved)) !== JSON.stringify(form);
  const list = useData<List>("items?kind=file&limit=500");
  const tools = useData<Obj[]>(assistant && h.can("tools") ? "tools" : "");
  const label = assistant
    ? t("Assistent", "Assistant")
    : t("Vorlage", "Template");
  const available = (list.data?.items || []).filter((f) =>
    f.actions.includes("use"),
  );
  const localFiles = available.some(
    (item) => item.local && meta.files?.some((ref: Obj) => ref.id === item.id),
  );
  const models = h.catalog.models.filter(
    (m) => !(local || localFiles) || !m.external,
  );
  const f = (k: string, v: unknown) =>
    set({ ...form, meta: { ...meta, [k]: v } });
  const close = () => {
    if (
      !saving &&
      (!dirty ||
        (!name && !meta.instructions && !meta.text) ||
        confirm(
          t("Ungespeicherte Eingaben verwerfen?", "Discard unsaved changes?"),
        ))
    )
      h.close();
  };
  function changed(o: Item) {
    update(o);
    set(defaults(o));
    lock(false);
    setError(undefined);
  }
  async function save() {
    if (saving || locked || (copy && !copyReady)) return;
    if (
      archived &&
      dirty &&
      !confirm(
        t(
          "Ein neuer Entwurf nimmt die Veröffentlichung und alle Freigaben zurück. Fortfahren?",
          "Saving a new draft withdraws publication and revokes existing shares. Continue?",
        ),
      )
    )
      return;
    saveBusy(true);
    setError(undefined);
    try {
      const body = { ...form, kind: d.name, rev: saved?.rev };
      const item = saved
        ? await patch<Item>("items/" + saved.id, body)
        : await post<Item>("items", body);
      changed(item);
      await invalidate("items", "assistants", "files/" + item.id + "/versions");
      good(label + " · " + t("Gespeichert", "Saved") + " · v" + item.rev);
      if (!assistant) h.close();
    } catch (e) {
      setError(e);
    } finally {
      saveBusy(false);
    }
  }
  async function withdraw() {
    if (
      !saved ||
      !confirm(
        t(
          "Alle Freigaben widerrufen und einen privaten Entwurf anlegen?",
          "Revoke all shares and create a private draft?",
        ),
      )
    )
      return;
    const next = await post<Item>(route(saved, "withdraw"), {
      rev: saved.rev,
      reviewed: true,
    });
    changed(next);
    await invalidate("items", "assistants");
  }
  return (
    <Modal
      title={label + (saved ? " · v" + saved.rev : "")}
      size={assistant ? "wide studioDialog" : "medium studioDialog"}
      close={close}
    >
      <div className={assistant ? "studioGrid" : "stack"}>
        <form
          className="stack studioConfig"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="stack studioBody">
            {saved && (
              <div className="spread wrap">
                <small className={archived ? "ok" : ""}>
                  {assistant
                    ? archived
                      ? t(
                          "Veröffentlicht · Freigaben separat",
                          "Published · sharing is separate",
                        )
                      : t("Privater Entwurf", "Private draft")
                    : t("Versionierte Vorlage", "Versioned template")}
                </small>
                <div className="row">
                  <Icon
                    disabled={dirty || saving || locked}
                    label={t("Versionen", "Versions")}
                    onClick={() => {
                      void call<Item>("items/" + saved.id)
                        .then((o) => h.open("versions", { o }))
                        .catch(setError);
                    }}
                  >
                    <History />
                  </Icon>
                  {h.can("share") && (!assistant || archived) && (
                    <Icon
                      label={t("Teilen", "Share")}
                      disabled={dirty || saving || locked}
                      onClick={() => h.open("share", { o: saved })}
                    >
                      <Share2 />
                    </Icon>
                  )}
                  {archived && (
                    <Action
                      className="quiet danger"
                      disabled={dirty || saving || locked}
                      onRun={withdraw}
                    >
                      {t("Zurücknehmen", "Withdraw")}
                    </Action>
                  )}
                </div>
              </div>
            )}
            <Field label="Name">
              <input
                maxLength={240}
                value={name}
                onChange={(e) => set({ ...form, name: e.target.value })}
                required
              />
            </Field>
            <Field label={t("Kurzbeschreibung", "Short description")}>
              <input
                maxLength={2000}
                value={meta.description || ""}
                onChange={(e) => f("description", e.target.value)}
              />
            </Field>
            {assistant ? (
              <>
                <div
                  className="row wrap"
                  role="group"
                  aria-label={t("Symbol", "Icon")}
                >
                  {Object.keys(icons).map((icon) => (
                    <Icon
                      key={icon}
                      label={t("Symbol", "Icon") + " · " + icon}
                      aria-pressed={(meta.icon || "bot") === icon}
                      onClick={() => f("icon", icon)}
                    >
                      <AssistantIcon name={icon} />
                    </Icon>
                  ))}
                </div>
                <Field
                  label={t("Anweisungen", "Instructions")}
                  hint={t(
                    "Keine Passwörter oder Zugangsschlüssel eintragen.",
                    "Do not enter passwords or credentials.",
                  )}
                >
                  <textarea
                    rows={4}
                    maxLength={32000}
                    value={meta.instructions || ""}
                    onChange={(e) => f("instructions", e.target.value)}
                  />
                </Field>
                <Field label={t("Modellprofil", "Model profile")}>
                  <select
                    value={meta.model || ""}
                    onChange={(e) => f("model", e.target.value)}
                  >
                    <option value="">
                      {t("Im Chat wählen", "Choose in chat")}
                    </option>
                    {meta.model && !models.some((m) => m.id === meta.model) && (
                      <option value={meta.model} disabled>
                        {t("Modell nicht verfügbar", "Model unavailable")}
                      </option>
                    )}
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {m.provider}
                        {m.external ? " · " + t("extern", "external") : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label={t("Gesprächseinstiege", "Conversation starters")}
                  hint={t(
                    "Pro Zeile eine Frage, maximal zwölf.",
                    "One question per line, up to twelve.",
                  )}
                >
                  <textarea
                    rows={2}
                    value={meta.starters?.join("\n") || ""}
                    onChange={(e) => f("starters", e.target.value.split("\n"))}
                  />
                </Field>
                <Field label={t("Stil", "Style")}>
                  <input
                    maxLength={2000}
                    value={meta.style || ""}
                    onChange={(e) => f("style", e.target.value)}
                  />
                </Field>
                <Field
                  label={t("Gedächtnisbereich", "Memory scope")}
                  hint={t(
                    "Beim Test und in Projekten bleibt persönliches Gedächtnis aus.",
                    "Personal memory is excluded from tests and projects.",
                  )}
                >
                  <select
                    value={meta.memory || "none"}
                    onChange={(e) => f("memory", e.target.value)}
                  >
                    <option value="none">
                      {t("Kein persönlicher Kontext", "No personal context")}
                    </option>
                    <option value="personal">
                      {t(
                        "Persönliche Einstellungen des jeweiligen Nutzers",
                        "Each user’s own preferences",
                      )}
                    </option>
                  </select>
                </Field>
              </>
            ) : copy ? (
              <>
                <h3>{t("Felder lokal ausfüllen", "Fill fields locally")}</h3>
                <small>
                  {t(
                    "Eine Kopie entsteht nach deiner Prüfung. Ändere die Platzhalter direkt in der Quelldatei und wähle anschließend deren neue Version.",
                    "A copy is made after review. Edit placeholders in the source file, then choose its updated version.",
                  )}
                </small>
                <CopySummary refFile={meta.files?.[0]} ready={canSaveCopy} />
              </>
            ) : (
              <>
                <Field
                  label={t("Vorlagentext", "Template text")}
                  hint={t(
                    "Felder in doppelten Klammern werden beim Einsetzen ausgefüllt.",
                    "Fill in fields between double braces when using the template.",
                  )}
                >
                  <textarea
                    rows={5}
                    value={meta.text || ""}
                    maxLength={95000}
                    required
                    onChange={(e) => f("text", e.target.value)}
                  />
                </Field>
                <div className="row wrap studioTokens">
                  {[
                    t("{{Thema}}", "{{Topic}}"),
                    t("{{Betrag:number}}", "{{Amount:number}}"),
                    t("{{Datum:date}}", "{{Date:date}}"),
                    t("{{Zeitraum:period}}", "{{Period:period}}"),
                    t("{{Quelle:file}}", "{{Source:file}}"),
                    t(
                      "{{Schwerpunkt:choice|Zeit|Kosten}}",
                      "{{Focus:choice|Time|Cost}}",
                    ),
                    t("{{Notizen:multiline}}", "{{Notes:multiline}}"),
                  ].map((tag) => (
                    <button
                      type="button"
                      key={tag}
                      onClick={() =>
                        f("text", ((meta.text || "") + " " + tag).trim())
                      }
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                <StyleFields
                  data={meta.fields || {}}
                  change={(data) => f("fields", data)}
                />
              </>
            )}
            {!copy && (
              <Field label={t("Ausgabeformat", "Output format")}>
                <input
                  maxLength={2000}
                  value={meta.format || ""}
                  onChange={(e) => f("format", e.target.value)}
                />
              </Field>
            )}
            <h3>
              {assistant
                ? t("Wissensquellen", "Knowledge sources")
                : copy
                  ? t("Vorlagendatei", "Template file")
                  : t("Referenzdateien", "Reference files")}
            </h3>
            {list.error && <Issue error={list.error} />}
            <Selection
              selected={meta.files || []}
              items={copy ? available.filter(canFill) : available}
              change={(refs) => {
                if (copy) canSaveCopy(false);
                f("files", copy ? refs.slice(-1) : refs);
              }}
            />
            {assistant && (h.can("tools") || !!meta.tools?.length) && (
              <>
                <h3>{t("Erlaubte Werkzeuge", "Allowed tools")}</h3>
                {tools.error && <Issue error={tools.error} />}
                <Selection
                  selected={meta.tools || []}
                  items={(tools.data || []).filter(
                    (x) => x.active && (!(local || localFiles) || !x.external),
                  )}
                  tools
                  change={(refs) => f("tools", refs)}
                />
                <small>
                  {t(
                    "Manuelle Verwendung mit eigener Berechtigung. Der Assistent startet keine Aktion.",
                    "Manual use requires each user’s permission. The assistant does not execute actions.",
                  )}
                </small>
              </>
            )}
            <CheckBox
              label={t(
                "Dauerhaft nur lokale Modelle",
                "Restrict to local models permanently",
              )}
              value={local}
              onChange={(v) => set({ ...form, local: v })}
              disabled={!!saved?.local}
            />
            <small>
              {t(
                "Datei- und Werkzeugrechte werden pro Konto geprüft. Lokale Quellen bleiben lokal.",
                "File and tool permissions are checked per account. Local sources stay local.",
              )}
            </small>
          </div>
          <div className="stack tight studioButtons">
            {!!error && <Issue error={error} />}
            <div className="row end wrap">
              {saved && dirty && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    set(defaults(saved));
                    setError(undefined);
                  }}
                >
                  {t("Verwerfen", "Discard")}
                </button>
              )}
              <button
                type="submit"
                className="primary"
                disabled={
                  saving ||
                  locked ||
                  !name.trim() ||
                  (copy && !copyReady) ||
                  !!(saved && archived && !dirty)
                }
              >
                {assistant
                  ? t("Als Entwurf speichern", "Save as draft")
                  : t("Speichern", "Save")}
              </button>
            </div>
          </div>
        </form>
        {assistant &&
          (saved ? (
            <TestPanel
              key={saved.id + saved.rev}
              o={saved}
              dirty={dirty}
              busyChange={lock}
              changed={changed}
            />
          ) : (
            <aside className="studioTrial stack tight">
              <h3 className="row">
                <LockKeyhole />
                {t("Privates Testgespräch", "Private test chat")}
              </h3>
              <p>
                {t(
                  "Speichere zuerst deinen Entwurf. Hier kannst du ihn dann mit einer eigenen Frage ausprobieren.",
                  "Save your draft to try it here with a question of your own.",
                )}
              </p>
              <small>
                {t(
                  "Der Testverlauf wird weder veröffentlicht noch in deine normale Chatliste übernommen.",
                  "Test history stays private and separate from your chat list.",
                )}
              </small>
            </aside>
          ))}
      </div>
    </Modal>
  );
}

function compose(h: ReturnType<typeof useHub>, local: boolean) {
  if (h.cid && !h.chat?.editable) flushSync(() => h.fresh());
  else h.go("chat");
  if (local) h.setLocal(true);
}

export function UseAssistant({ o, close }: { o: Item; close: () => void }) {
  const h = useHub();
  const status = useData<Status>(statusPath(o));
  const s = status.data,
    profile = h.catalog.models.find((m) => m.id === o.meta.model);
  const [starter, select] = useState("");
  const allowed =
    !!s && !s.problem && s.rev === o.rev && !(h.local && profile?.external);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function start() {
    const current = await call<Status>(statusPath(o));
    if (!alive.current) return;
    if (current.rev !== o.rev || current.problem)
      throw new Error(
        current.problem ||
          t(
            "Definition geändert · erneut öffnen",
            "Definition changed · reopen",
          ),
      );
    compose(h, current.local);
    h.setAssistant(o);
    if (o.meta.model) h.choose([o.meta.model]);
    if (starter) h.insert(starter);
    close();
  }
  return (
    <Modal title={o.name} close={close} size="medium">
      <div className="stack">
        {o.meta.description && <p>{o.meta.description}</p>}
        {status.error ? (
          <Issue error={status.error} />
        ) : !s ? (
          <Busy />
        ) : (
          <>
            {s.problem && <DependencyIssue state={s} />}
            {s.rev !== o.rev && (
              <Issue
                error={t(
                  "Definition geändert · erneut öffnen",
                  "Definition changed · reopen",
                )}
              />
            )}
            {h.local && profile?.external && (
              <Issue
                error={t(
                  "Aktueller Chat erlaubt nur lokale Modelle",
                  "This chat only allows local models",
                )}
              />
            )}
            <div className="stack tight">
              <strong>
                {profile
                  ? profile.name + " · " + profile.provider
                  : t("Modell aus dem Chat", "Current chat model")}
              </strong>
              <small>
                {o.ownerName || t("Eigenes Konto", "Own account")} · v{o.rev} ·{" "}
                {s.local
                  ? t("Nur lokal", "Local only")
                  : t(
                      "Ziel vor externem Versand prüfen",
                      "Review external destination before sending",
                    )}
              </small>
              <small>
                {o.meta.memory === "personal"
                  ? t(
                      "Verwendet deine persönlichen Einstellungen, soweit erlaubt.",
                      "Uses your preferences where permitted.",
                    )
                  : t(
                      "Ohne persönliche Anweisungen und Gedächtnis.",
                      "No personal instructions or memory.",
                    )}
              </small>
              {s.files.map((f) => (
                <div className="row" key={f.id}>
                  <FileText />
                  <span className="break">
                    {f.name} · v{f.rev}
                  </span>
                </div>
              ))}
              {s.tools.map((tool) => (
                <div className="row" key={tool.id}>
                  <Wrench />
                  <span className="break">
                    {tool.name} · v{tool.rev} · {tool.risk}
                  </span>
                </div>
              ))}
              {!!s.tools.length && (
                <small>
                  {t(
                    "Werkzeuge lassen sich nur manuell im Bereich Werkzeuge starten.",
                    "Tools are started manually in the Tools section.",
                  )}
                </small>
              )}
            </div>
            <details className="expand">
              <summary>
                {t("Anweisungen prüfen", "Review instructions")}
              </summary>
              {[o.meta.instructions, o.meta.style, o.meta.format]
                .filter(Boolean)
                .map((text, i) => (
                  <p key={i} style={{ whiteSpace: "pre-wrap" }}>
                    {text}
                  </p>
                ))}
            </details>
            {!!o.meta.starters?.length && (
              <div className="stack tight">
                <h3>{t("Gesprächseinstieg", "Conversation starter")}</h3>
                {["", ...o.meta.starters].map((s: string, i: number) => (
                  <label className="check" key={i}>
                    <input
                      type="radio"
                      name="starter"
                      checked={s === starter}
                      onChange={() => select(s)}
                    />
                    <span>
                      {s ||
                        t("Aktuellen Entwurf behalten", "Keep current draft")}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <div className="formbuttons">
              <button type="button" onClick={close}>
                {t("Abbrechen", "Cancel")}
              </button>
              <Action className="primary" disabled={!allowed} onRun={start}>
                {t("Im Chat verwenden", "Use in chat")}
                <ArrowRight />
              </Action>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function UseTemplate({ o }: { o: Item }) {
  if (o.meta.fields?.mode === "copy") return <FillCopy o={o} />;
  return <PromptForm o={o} />;
}

function PromptForm({ o }: { o: Item }) {
  const h = useHub(),
    fields = templateFields(o.meta.text || "");
  const status = useData<Status>(statusPath(o)),
    s = status.data;
  const query = useData<List>(
    fields.some((f) => f.type === "file") ? "items?kind=file&limit=500" : "",
  );
  const candidates =
    query.data?.items.filter(
      (f) =>
        f.actions.includes("use") &&
        (!h.project || f.project === h.project.id) &&
        !s?.files.some((r) => r.id === f.id),
    ) || [];
  const [values, set] = useState(new Map<string, string>()),
    [dates, end] = useState(new Map<string, string>());
  const [settings, style] = useState<Settings>(o.meta.fields || {});
  const [error, setError] = useState<unknown>(),
    [pending, wait] = useState(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const resolved = new Map(values),
    attached: Ref[] = [];
  let valid = true;
  for (const field of fields) {
    const value = values.get(field.key);
    if (!value?.trim()) valid = false;
    if (field.type === "file") {
      const f = candidates.find((x) => x.id === value);
      if (f) {
        resolved.set(field.key, f.name);
        if (!attached.some((item) => item.id === f.id)) attached.push(f);
      } else {
        valid = false;
        resolved.delete(field.key);
      }
    }
    if (field.type === "period") {
      const final = dates.get(field.key);
      if (!value || !final || value > final) valid = false;
      else resolved.set(field.key, value + " – " + final);
    }
  }
  const text = previewTemplate(
    o.meta.text,
    resolved,
    o.meta.format,
    settings,
    t,
  );
  const disabled =
    !valid ||
    !s ||
    !!s.problem ||
    s.rev !== o.rev ||
    pending ||
    !text.trim() ||
    text.length > 300000;
  async function insert(task = false) {
    if (disabled) return;
    wait(true);
    setError(undefined);
    try {
      const checked = await post<{ files: Ref[]; local: boolean }>(
        route(o, "resolve"),
        {
          rev: o.rev,
          release: o.releaseId,
          files: attached.map((f) => ({ id: f.id, rev: f.rev })),
        },
      );
      if (!alive.current) return;
      if (task) {
        h.open("task", {
          text,
          relatedFile: checked.files[0]?.id,
          local: checked.local || h.local,
        });
        return;
      }
      compose(h, checked.local);
      h.insert(text);
      checked.files.forEach((f) => h.attach(f));
      h.close();
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) wait(false);
    }
  }
  return (
    <Modal title={o.name} close={h.close} size="medium">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void insert(
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
              "task",
          );
        }}
      >
        <small>
          {o.ownerName || t("Eigenes Konto", "Own account")} · v{o.rev}
          {s?.local ? " · " + t("Nur lokal", "Local only") : ""}
        </small>
        {status.error ? (
          <Issue error={status.error} />
        ) : s?.problem ? (
          <DependencyIssue state={s} />
        ) : !s ? (
          <Busy />
        ) : s.rev !== o.rev ? (
          <Issue
            error={t(
              "Vorlage geändert · erneut öffnen",
              "Template changed · reopen",
            )}
          />
        ) : null}
        {!!error && <Issue error={error} />}
        {query.error && <Issue error={query.error} />}
        {fields.map(({ key, name, type, options }) => {
          const edit = (value: string) => set(new Map(values).set(key, value));
          const value = values.get(key) || "";
          if (type === "period")
            return (
              <div className="cols" key={key}>
                <Field label={name + " · " + t("Von", "From")}>
                  <input
                    type="date"
                    value={value}
                    required
                    onChange={(e) => edit(e.target.value)}
                  />
                </Field>
                <Field label={name + " · " + t("Bis", "To")}>
                  <input
                    type="date"
                    value={dates.get(key) || ""}
                    min={value}
                    required
                    onChange={(e) =>
                      end(new Map(dates).set(key, e.target.value))
                    }
                  />
                </Field>
              </div>
            );
          return (
            <Field key={key} label={name}>
              {type === "file" || type === "choice" ? (
                <select
                  value={value}
                  required
                  onChange={(e) => edit(e.target.value)}
                >
                  <option value="">{t("Bitte auswählen", "Choose")}</option>
                  {type === "file"
                    ? candidates.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} · v{f.rev}
                          {f.local ? " · " + t("Nur lokal", "Local only") : ""}
                        </option>
                      ))
                    : options.map((s, i) => <option key={i}>{s}</option>)}
                </select>
              ) : type === "multiline" ? (
                <textarea
                  required
                  rows={3}
                  value={value}
                  onChange={(e) => edit(e.target.value)}
                />
              ) : (
                <input
                  required
                  type={type}
                  step={type === "number" ? "any" : undefined}
                  value={value}
                  onChange={(e) => edit(e.target.value)}
                />
              )}
            </Field>
          );
        })}
        <StyleFields data={settings} change={style} />
        <div className="stack tight">
          <h3>{t("Vorschau", "Preview")}</h3>
          <p className="studioPrompt scroll" dir="auto">
            {text}
          </p>
          {[...(s?.files || []), ...attached].map((f) => (
            <small className="row break" key={f.id}>
              <FileText />
              {f.name} · v{f.rev}
            </small>
          ))}
        </div>
        <small>
          {t(
            "Einsetzen ersetzt den Nachrichtentext. Du entscheidest im Chat, wann du sendest.",
            "Inserting replaces the draft text. You decide when to send.",
          )}
        </small>
        <div className="formbuttons">
          <button
            className="primary"
            value="insert"
            type="submit"
            disabled={disabled}
          >
            {t("Einsetzen", "Insert")}
            <ArrowRight />
          </button>
          {h.can("tasks") &&
            !h.temp &&
            !h.project &&
            (s?.files.length || 0) + attached.length <= 1 && (
              <button
                style={{ order: -1 }}
                value="task"
                type="submit"
                disabled={disabled}
              >
                {t("Als Aufgabe planen", "Schedule a task")}
              </button>
            )}
        </div>
      </form>
    </Modal>
  );
}

export function Registry({ kind }: { kind: string }) {
  const h = useHub(),
    assistant = kind === "assistant";
  const [directory, browse] = useState(false);
  const [query, filter] = useState(""),
    [archived, archive] = useState(false),
    [selected, show] = useState<Item>(),
    [limit, more] = useState(100);
  const list = useData<List>("items?kind=" + kind + "&limit=" + limit);
  const title = assistant
    ? t("Assistent", "Assistant")
    : t("Vorlage", "Template");
  const rows = list.data?.items.filter(
    (o) =>
      !!o.meta.archive === archived &&
      [o.name, o.meta.description, o.ownerName]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function open(o: Item) {
    if (assistant) show(o);
    else h.open("templateUse", { o });
  }
  if (directory) return <ExtensionDirectory close={() => browse(false)} />;
  return (
    <div className="stack studioLibrary">
      <div className="formbar">
        <Find value={query} onChange={filter} />
        {!assistant && h.can("chat") && h.can("office") && (
          <button
            type="button"
            onClick={() => h.open("template", { fromFile: true })}
          >
            <FileText />
            {t("Aus Datei", "From file")}
          </button>
        )}
        <button type="button" onClick={() => browse(true)}>
          <ShieldCheck />
          {t("Erweiterungen", "Extensions")}
        </button>
        <button
          type="button"
          aria-pressed={archived}
          onClick={() => archive(!archived)}
        >
          {t("Archiv", "Archive")}
        </button>
        {h.can("chat") && (
          <button
            type="button"
            className="primary"
            onClick={() => h.open(kind)}
          >
            <Plus />
            {title}
          </button>
        )}
      </div>
      {list.error ? (
        <Issue error={list.error} />
      ) : !rows ? (
        <Busy />
      ) : !rows.length ? (
        <Empty
          icon={assistant ? Bot : BookOpen}
          title={t("Keine passenden Einträge", "No matching entries")}
        >
          {!query && !archived && (
            <p>
              {assistant
                ? t(
                    "Erstelle einen privaten Entwurf und probiere ihn im Testgespräch aus.",
                    "Create a private draft and try it in a test chat.",
                  )
                : t(
                    "Speichere wiederkehrende Aufgaben mit Feldern und Referenzdateien.",
                    "Save recurring prompts with input fields and reference files.",
                  )}
            </p>
          )}
        </Empty>
      ) : (
        <div className="dataList">
          {rows.map((o) => {
            const mine = o.owner === h.user.id && h.can("chat"),
              verified = published(o);
            return (
              <div className="entry" key={o.id}>
                <button
                  className="grow quiet studioOpen"
                  type="button"
                  onClick={() => open(o)}
                >
                  {assistant ? (
                    <AssistantIcon name={o.meta.icon} />
                  ) : (
                    <BookOpen />
                  )}
                  <span className="entryName">
                    <strong>{o.name}</strong>
                    <small>
                      {o.meta.description ||
                        o.meta.text?.slice(0, 120) ||
                        o.meta.starters?.[0] ||
                        title}
                    </small>
                    <small>
                      {o.ownerName} · v{o.rev}
                      {assistant
                        ? " · " +
                          (verified
                            ? t("Veröffentlicht", "Published")
                            : t("Privater Entwurf", "Private draft"))
                        : ""}
                      {o.local ? " · " + t("Nur lokal", "Local only") : ""}
                    </small>
                  </span>
                </button>
                {mine && (
                  <Icon
                    label={t("Bearbeiten", "Edit") + " · " + o.name}
                    onClick={() => h.open(kind, { o })}
                  >
                    <Pencil />
                  </Icon>
                )}
                <Drop
                  align="end"
                  label={t("Mehr zu ", "Options for ") + o.name}
                  items={[
                    h.can("chat") &&
                      o.actions?.includes("use") && {
                        label: t("Kopie anlegen", "Duplicate"),
                        icon: Copy,
                        click: () =>
                          h.open(kind, {
                            o: {
                              ...o,
                              id: null,
                              name: o.name.slice(0, 230) + " (2)",
                            },
                          }),
                      },
                    mine && {
                      label: t("Versionen", "Versions"),
                      icon: History,
                      click: () => h.open("versions", { o }),
                    },
                    mine &&
                      !assistant &&
                      h.can("export") &&
                      o.actions?.includes("download") && {
                        label: t(
                          "Vorlage als JSON exportieren",
                          "Export template as JSON",
                        ),
                        icon: Download,
                        click: () =>
                          save(
                            "templates/" + o.id + "/export?rev=" + o.rev,
                            "Chatbob-Template.json",
                          ),
                      },
                    ...itemOptions(h, o).filter(
                      (v) =>
                        v &&
                        mine &&
                        (v.icon !== Share2 || !assistant || verified) &&
                        v.icon !== Pencil,
                    ),
                  ]}
                />
              </div>
            );
          })}
        </div>
      )}
      {list.data && list.data.count > limit && limit < 500 && (
        <button type="button" onClick={() => more(Math.min(limit + 100, 500))}>
          {t("Mehr laden", "Show more")}
        </button>
      )}
      {selected && <UseAssistant o={selected} close={() => show(undefined)} />}
    </div>
  );
}

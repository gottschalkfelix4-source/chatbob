import { Fragment, lazy, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  ChevronRight,
  RefreshCw,
  ShieldCheck,
  Wrench,
  Plus,
} from "lucide-react";
import {
  call,
  date,
  good,
  invalidate,
  post,
  t,
  type Item,
  type Obj,
} from "./api";
import { useHub } from "./state";
import {
  Action,
  Busy,
  CheckBox,
  Empty,
  Field,
  Find,
  Icon,
  Issue,
  Modal,
  Tabs,
} from "./ui";
import "./extension-directory.css";

const root = "assistants/directory";
// Do not reuse a previous visit's review form, dependency names or recipient list.
function useDirectory<T>(path: string, interval = 0) {
  const { user } = useHub();
  return useQuery<T, Error>({
    queryKey: [path, user.id],
    queryFn: ({ signal }) => call<T>(path, "GET", undefined, signal),
    enabled: !!path,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: interval || false,
  });
}
const ToolRun = lazy(() =>
  import("./Tools").then((m) => ({ default: m.ToolRun })),
);
const label = (kind: string) =>
  kind === "hidden"
    ? t("Quelle nicht mehr sichtbar", "Source no longer visible")
    : kind === "tool"
      ? t("Werkzeug", "Tool")
      : kind === "template"
        ? t("Vorlage", "Template")
        : t("Assistent", "Assistant");
const states= (): Record<string, string> => ({
  pending: t("In Prüfung", "Pending review"),
  approved: t("Geprüft, Freigabe offen", "Reviewed, awaiting publication"),
  published: t("Veröffentlicht", "Published"),
  rejected: t("Abgelehnt", "Rejected"),
  withdrawn: t("Zurückgezogen", "Withdrawn"),
  retired: t("Freigabe erloschen", "Approval expired"),
});
const actions= (): Record<string, string> => ({
  approve: t("Prüfung bestätigen", "Approve review"),
  reject: t("Ablehnen", "Reject"),
  publish: t("Veröffentlichen", "Publish"),
  withdraw: t("Zurückziehen", "Withdraw"),
  exclude: t("Zielgruppe verkleinern", "Reduce audience"),
});
const features= (): Record<string, string> => ({
  tools: t("Werkzeuge", "Tools"),
  chat: "Chat",
  office: t("Dokumente", "Documents"),
  knowledge: t("Wissen", "Knowledge"),
  research: t("Recherche", "Research"),
  web: t("Websuche", "Web search"),
  upload: t("Dateien hochladen", "Upload files"),
  export: t("Exportieren", "Export"),
  share: t("Freigeben", "Share"),
  memory: t("Gedächtnis", "Memory"),
  voice: t("Sprache", "Voice"),
  media: t("Medien", "Media"),
  tasks: t("Aufgaben", "Tasks"),
  delete: t("Löschen", "Delete"),
  public: t("Öffentliche Links", "Public links"),
  personal: t("Persönliche Dienste", "Personal services"),
});
const level = (risk: string) =>
  risk === "write"
    ? t("Schreiben", "Write")
    : risk === "draft"
      ? t("Entwurf", "Draft")
      : t("Lesen", "Read");
function kindIcon(kind: string) {
  if (kind === "hidden") return <ShieldCheck />;
  return kind === "tool" ? (
    <Wrench />
  ) : kind === "template" ? (
    <BookOpen />
  ) : (
    <Bot />
  );
}
function recipient(g: Obj) {
  return (
    (g.type === "group" ? t("Gruppe", "Group") : t("Konto", "Account")) +
    " · " +
    g.name +
    (g.expires ? t(" · bis ", " · until ") + date(g.expires) : "")
  );
}
type Target = { type: string; id: string };
type Entry = {
  id: string;
  kind: string;
  name: string;
  rev: number;
  state: string;
  description?: string;
  created: number;
  published?: number;
  ended?: number;
  problem?: string;
  stamp: string;
};
type Mode = "catalog" | "manage";
type Decision = "approve" | "reject" | "publish" | "withdraw" | "exclude";

function AudiencePicker({
  audience,
  targets,
  change,
  limit = 100,
}: {
  audience: Obj[];
  targets: Target[];
  change: (targets: Target[]) => void;
  limit?: number;
}) {
  return (
    <div className="stack tight releaseAudience scroll">
      {audience.map((g) => {
        const selected = (r: Target) => r.type === g.type && r.id === g.id;
        const on = targets.some(selected);
        return (
          <CheckBox
            key={g.type + g.id}
            label={recipient(g)}
            value={on}
            disabled={!on && targets.length >= limit}
            onChange={(v) =>
              change(
                v
                  ? [...targets, { type: g.type, id: g.id }]
                  : targets.filter((r) => !selected(r)),
              )
            }
          />
        );
      })}
    </div>
  );
}

function Plan({ plan }: { plan: Obj }) {
  const c = plan.content;
  const mode = c.fields?.mode;
  const settings = Object.entries({
    tone: t("Ton", "Tone"),
    audience: t("Leserschaft", "Audience"),
    length: t("Länge", "Length"),
    correction: t("Korrektur", "Correction"),
  }).filter(([key]) => c.fields?.[key]);
  return (
    <section className="stack releasePlan">
      <div className="row">
        {kindIcon(plan.kind)}
        <strong>
          {plan.name} · v{plan.rev}
        </strong>
      </div>
      {plan.description && <p>{plan.description}</p>}
      <dl>
        <dt>{t("Rechte", "Rights")}</dt>
        <dd>
          {plan.rights.map((key: string) => features()[key] || key).join(", ")} ·{" "}
          {t("Verwenden", "Use")}
        </dd>
        {plan.kind !== "tool" && (
          <>
            <dt>{t("Datenweg", "Data policy")}</dt>
            <dd>
              {plan.local
                ? t("Nur lokal", "Local only")
                : t(
                    "Vor externem Versand Ziel prüfen",
                    "Review destination before external transfer",
                  )}
            </dd>
          </>
        )}
        {mode && mode !== "standard" && (
          <>
            <dt>{t("Vorlagenmodus", "Template mode")}</dt>
            <dd>
              {mode === "copy"
                ? t(
                    "Dateikopie. Original verwenden, bearbeiten und herunterladen. In Projekten ist dort zusätzlich das Bearbeitungsrecht nötig.",
                    "File copy. Requires use, edit and download rights on the original. Project files also require project edit rights.",
                  )
                : mode === "learn"
                  ? t("Lernen", "Learning")
                  : t("Schreiben", "Writing")}
            </dd>
          </>
        )}
        {plan.kind === "assistant" && (
          <>
            <dt>{t("Modell", "Model")}</dt>
            <dd>
              {plan.model ? (
                <>
                  {plan.model.name} · v{plan.model.modelRev}
                  <br />
                  {plan.model.target}
                </>
              ) : (
                t("Aus dem Chat", "Current chat model")
              )}
            </dd>
            <dt>{t("Gedächtnis", "Memory")}</dt>
            <dd>
              {c.memory === "personal"
                ? t(
                    "Persönliche Einstellungen, soweit erlaubt",
                    "Personal settings if permitted",
                  )
                : t(
                    "Ohne Gedächtnis und persönliche Anweisungen",
                    "No memory or personal instructions",
                  )}
            </dd>
          </>
        )}
        {!!plan.files.length && (
          <>
            <dt>{t("Dateien", "Files")}</dt>
            <dd>
              {plan.files.map((file: Obj) => (
                <div key={file.id}>
                  {file.name} · v{file.rev}
                  {file.anchor ? " · " + file.anchor : ""}
                </div>
              ))}
            </dd>
          </>
        )}
      </dl>
      {plan.tools.map((tool: Obj) => (
        <div className="stack tight" key={tool.id}>
          <strong>
            {tool.name} · v{tool.rev} · {level(tool.risk)}
          </strong>
          <dl>
            <dt>{t("Ziel", "Destination")}</dt>
            <dd>
              {tool.protocol === "mcp"
                ? "MCP · " + tool.operation
                : tool.method}{" "}
              · {tool.target}
            </dd>
            <dt>{t("Zugang", "Access")}</dt>
            <dd>
              {tool.auth === "personal"
                ? t(
                    "Eigener Zugang erforderlich",
                    "Personal connection required",
                  )
                : t("Dienstkonto", "Shared service account")}{" "}
              ·{" "}
              {tool.external
                ? t("Extern", "External")
                : t("Intern", "Internal")}
            </dd>
            <dt>{t("Kosten", "Cost")}</dt>
            <dd>
              {tool.price == null
                ? t("Unbekannt", "Unknown")
                : tool.price + " " + tool.currency}
            </dd>
            <dt>{t("Grenzen", "Limits")}</dt>
            <dd>
              {tool.timeout} s · {tool.maxKB} KiB
            </dd>
            {!!tool.recipient && (
              <>
                <dt>{t("Empfängerfeld", "Recipient field")}</dt>
                <dd>{tool.recipient}</dd>
              </>
            )}
            <dt>{t("Wirkung", "Effect")}</dt>
            <dd>{tool.consequence}</dd>
          </dl>
          <details className="expand">
            <summary>
              {t("Ein- und Ausgabeschema", "Input and output schema")}
            </summary>
            <pre>
              {JSON.stringify(
                { input: tool.input, output: tool.output },
                null,
                2,
              )}
            </pre>
          </details>
        </div>
      ))}
      {plan.kind !== "tool" && (
        <div>
          <h3>
            {plan.kind === "assistant"
              ? t("Anweisungen", "Instructions")
              : t("Vorlagentext", "Template text")}
          </h3>
          <div className="releasePrompt scroll">{c.instructions || c.text}</div>
          {c.starters?.length > 0 && <p>{c.starters.join(" · ")}</p>}
          {c.style && (
            <p>
              {t("Stil", "Style")} · {c.style}
            </p>
          )}
          {c.format && (
            <p>
              {t("Format", "Format")} · {c.format}
            </p>
          )}
          {!!settings.length && (
            <dl>
              {settings.map(([key, title]) => (
                <Fragment key={key}>
                  <dt>{title}</dt>
                  <dd>{c.fields[key]}</dd>
                </Fragment>
              ))}
            </dl>
          )}
        </div>
      )}
      {!!plan.tools.length && (
        <small>
          {t(
            "Werkzeuge starten nur über die eigene Vorschau und Auftragsfreigabe.",
            "Tools run only through the separate preview and request approval.",
          )}
        </small>
      )}
    </section>
  );
}

function Submit({ close, done }: { close: () => void; done: () => void }) {
  const h = useHub();
  const sources = useDirectory<Item[]>(root + "/sources");
  const [chosen, setChosen] = useState(""),
    [targets, setTargets] = useState<Target[]>([]),
    [agreed, agree] = useState(false);
  const options = useDirectory<Obj>(
    chosen ? root + "/options/" + chosen : "",
    15000,
  );
  const option = options.data;
  function reset() {
    agree(false);
    setTargets([]);
  }
  useEffect(reset, [option?.stamp]);
  async function submit() {
    try {
      await post(root + "/submit/" + chosen, {
        audience: targets,
        confirmed: agreed,
        stamp: option!.stamp,
      });
    } catch (error) {
      reset();
      await invalidate(root);
      throw error;
    }
    await invalidate(root);
    good(t("Zur Prüfung eingereicht", "Submitted for review"));
    done();
  }
  return (
    <Modal
      title={t("Erweiterung einreichen", "Submit extension")}
      close={close}
      size="medium studioDialog"
    >
      <div className="stack releaseDetail">
        <p>
          {t(
            "Wähle eine eigene Vorlage, einen veröffentlichten Assistenten oder ein verwaltetes Werkzeug. Jede Version wird einzeln geprüft.",
            "Choose your template, a published assistant or a managed tool. Each version is reviewed separately.",
          )}
        </p>
        {sources.error ? (
          <Issue error={sources.error} />
        ) : !sources.data ? (
          <Busy />
        ) : !sources.data.length ? (
          <p>
            {t(
              "Keine weitere Version verfügbar. Bereits eingereichte Einträge findest du im Verlauf.",
              "No other version is available. See the review history for existing submissions.",
            )}
          </p>
        ) : (
          <Field label={t("Quelle", "Source")}>
            <select
              value={chosen}
              onChange={(e) => {
                setChosen(e.target.value);
                reset();
              }}
            >
              <option value="">{t("Bitte auswählen", "Choose an item")}</option>
              {sources.data.map((o) => (
                <option key={o.id} value={o.id}>
                  {label(o.kind)} · {o.name} · v{o.rev}
                </option>
              ))}
            </select>
          </Field>
        )}
        {chosen &&
          (options.error ? (
            <Issue error={options.error} retry={options.refetch} />
          ) : !option ? (
            <Busy />
          ) : (
            <>
              <Plan plan={option.plan} />
              <h3>{t("Zielgruppe", "Audience")}</h3>
              <small>
                {t(
                  "Nur bereits zum Verwenden berechtigte Kontakte und Gruppen sind wählbar. Die prüfende Verwaltung braucht ebenfalls Zugriff auf die Quelle und alle Abhängigkeiten.",
                  "Only users and groups with existing use rights can be selected. The reviewer also needs access to the source and all dependencies.",
                )}
              </small>
              {!!option.audience.length && (
                <AudiencePicker
                  audience={option.audience}
                  targets={targets}
                  change={(next) => {
                    agree(false);
                    setTargets(next);
                  }}
                />
              )}
              {!option.audience.length &&
                (option.plan.kind === "tool" ? (
                  <p>
                    {t(
                      "Unter Werkzeuge zuerst die zugelassenen Konten oder Gruppen festlegen.",
                      "First select the allowed accounts or groups under Tools.",
                    )}
                  </p>
                ) : (
                  <Action
                    onRun={async () => {
                      const o = await call<Item>("items/" + chosen);
                      close();
                      h.open("share", { o });
                    }}
                  >
                    {t("Freigaben verwalten", "Manage sharing")}
                  </Action>
                ))}
              {!!targets.length && (
                <CheckBox
                  value={agreed}
                  onChange={agree}
                  label={t(
                    "Ich habe diesen Stand, die Rechte und die ausgewählten Empfänger geprüft.",
                    "I have checked this version, required rights and selected recipients.",
                  )}
                />
              )}
              <div className="formbuttons">
                <button onClick={close}>{t("Abbrechen", "Cancel")}</button>
                <Action
                  className="primary"
                  disabled={!agreed || !targets.length}
                  onRun={submit}
                >
                  {t("Zur Prüfung einreichen", "Submit for review")}
                </Action>
              </div>
            </>
          ))}
      </div>
    </Modal>
  );
}

function Details({
  entry,
  mode,
  close,
  run,
}: {
  entry: Entry;
  mode: Mode;
  close: () => void;
  run: (data: Item) => void;
}) {
  const [confirm, setConfirm] = useState<Decision>();
  const [agreed, agree] = useState(false);
  const [targets, setTargets] = useState<Target[]>([]);
  const path = root + "/entry/" + entry.id;
  const detail = useDirectory<Obj>(path + "?view=" + mode, 12000);
  const d = detail.data;
  const valid = d && !d.ended && !d.problem;
  function choose(action?: Decision) {
    setConfirm(action);
    agree(false);
    setTargets([]);
  }
  useEffect(() => choose(), [d?.scope, d?.state, d?.problem, detail.error]);
  async function act() {
    if (!confirm || !agreed || !d) return;
    if (confirm === "exclude" && (!d.exclude || !targets.length)) return;
    let result: Obj;
    try {
      result = await post<Obj>(path + "/" + confirm, {
        confirmed: agreed,
        stamp: d.stamp,
        ...(confirm === "approve" ||
        confirm === "publish" ||
        confirm === "exclude"
          ? { scope: d.scope }
          : {}),
        ...(confirm === "exclude" ? { audience: targets } : {}),
      });
    } catch (error) {
      choose();
      await invalidate(root);
      throw error;
    }
    choose();
    if (confirm !== "approve" && confirm !== "exclude") close();
    await invalidate(root);
    good(
      confirm === "exclude"
        ? t("Zielgruppe verkleinert", "Audience reduced")
        : states()[result.state],
    );
  }
  const descriptions = {
    approve: t(
      "Ich habe den Inhalt, alle Ziele und die benötigten Rechte geprüft. Diese Prüfung veröffentlicht noch nichts.",
      "I reviewed the definition, destinations and permissions. This review does not publish the item.",
    ),
    publish: t(
      "Diese geprüfte Version für die aufgeführte Zielgruppe veröffentlichen.",
      "Publish this reviewed version to the listed recipients.",
    ),
    withdraw: t(
      "Den Eintrag aus der Galerie entfernen. Die separaten Freigaben der Quelle bleiben bestehen.",
      "Remove the directory listing. The original sharing permissions remain in effect.",
    ),
    exclude: t(
      "Galeriezugriff über die ausgewählten Freigaben zurücknehmen. Eine Erweiterung der Zielgruppe braucht eine neue Prüfung.",
      "Withdraw gallery access via these selected grants. Restoring them requires a new review.",
    ),
    reject: t(
      "Diese Einreichung ablehnen. Sie muss anschließend neu eingereicht werden.",
      "Reject this submission. A new review requires a fresh submission.",
    ),
  };
  return (
    <Modal
      title={label(d?.kind || entry.kind) + " · v" + entry.rev}
      close={close}
      size="medium studioDialog"
    >
      {detail.error ? (
        <Issue error={detail.error} retry={detail.refetch} />
      ) : !d ? (
        <Busy />
      ) : (
        <div className="stack releaseDetail">
          <small>
            {states()[d.state]} ·{" "}
            {date(d.ended || d.published || d.reviewed || d.created)}
          </small>
          {d.plan && confirm !== "exclude" ? (
            <Plan plan={d.plan} />
          ) : (
            <strong>
              {d.name || label(d.kind)} · v{d.rev}
            </strong>
          )}
          {d.problem && <Issue error={d.problem} />}
          {d.audience && confirm !== "exclude" && (
            <div>
              <h3>{t("Zielgruppe", "Audience")}</h3>
              <div className="releaseAudience scroll">
                {d.audience.map((g: Obj) => (
                  <p key={g.type + g.id}>{recipient(g)}</p>
                ))}
              </div>
              {!!d.removed && (
                <small>
                  {t("Zurückgenommene Freigaben", "Withdrawn grants")} ·{" "}
                  {d.removed}
                </small>
              )}
            </div>
          )}
          {d.published && confirm !== "exclude" && (
            <small>
              {t("Geprüft", "Reviewed")} · {date(d.reviewed)} ·{" "}
              {d.stamp.slice(0, 12)}
            </small>
          )}
          {mode === "catalog" && valid && (
            <div className="formbuttons">
              <Action
                className="primary"
                onRun={async () => {
                  try {
                    const item = await post<Item>(path + "/open", {
                      stamp: d.stamp,
                    });
                    run(item);
                  } catch (error) {
                    await invalidate(root);
                    throw error;
                  }
                }}
              >
                {d.kind === "tool"
                  ? t("Werkzeug öffnen", "Open tool")
                  : d.kind === "assistant"
                    ? t("Assistent öffnen", "Open assistant")
                    : t("Vorlage ausfüllen", "Fill in template")}{" "}
                <ArrowRight />
              </Action>
            </div>
          )}
          {mode === "manage" &&
            !d.ended &&
            (confirm && (confirm !== "exclude" || d.exclude) ? (
              <div className="stack">
                {confirm === "exclude" && (
                  <>
                    <h3>{t("Für wen zurückziehen?", "Withdraw for whom?")}</h3>
                    <small>
                      {t(
                        "Direkter Zugriff und andere Gruppenfreigaben bleiben bestehen. Für alle Empfänger „Zurückziehen“ wählen.",
                        "Direct access to the source stays in effect. Other eligible groups or accounts may still provide gallery access. Choose Withdraw to remove the listing for everyone.",
                      )}
                    </small>
                    <AudiencePicker
                      audience={d.audience}
                      targets={targets}
                      limit={d.audience.length - 1}
                      change={(next) => {
                        agree(false);
                        setTargets(next);
                      }}
                    />
                    <small role="status">
                      {t("Verbleibende Freigaben", "Remaining grants")} ·{" "}
                      {d.audience.length - targets.length} / {d.audience.length}
                    </small>
                  </>
                )}
                <CheckBox
                  label={descriptions[confirm]}
                  value={agreed}
                  disabled={confirm === "exclude" && !targets.length}
                  onChange={agree}
                />
                <div className="formbuttons">
                  <button onClick={() => choose()}>
                    {t("Abbrechen", "Cancel")}
                  </button>
                  <Action
                    onRun={act}
                    disabled={
                      !agreed || (confirm === "exclude" && !targets.length)
                    }
                    className={
                      confirm === "withdraw" ||
                      confirm === "reject" ||
                      confirm === "exclude"
                        ? "danger"
                        : "primary"
                    }
                  >
                    {actions()[confirm]}
                  </Action>
                </div>
              </div>
            ) : (
              <div className="formbuttons">
                {d.exclude && (
                  <button onClick={() => choose("exclude")}>
                    {actions().exclude}
                  </button>
                )}
                {d.withdraw && (
                  <button className="danger" onClick={() => choose("withdraw")}>
                    {actions().withdraw}
                  </button>
                )}
                {d.approve && (
                  <button onClick={() => choose("reject")}>
                    {actions().reject}
                  </button>
                )}
                {d.approve && (
                  <button className="primary" onClick={() => choose("approve")}>
                    {actions().approve}
                  </button>
                )}
                {d.publish && (
                  <button className="primary" onClick={() => choose("publish")}>
                    {actions().publish}
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </Modal>
  );
}

export default function ExtensionDirectory({ close }: { close: () => void }) {
  const h = useHub();
  const [mode, setMode] = useState<Mode>("catalog");
  const [text, change] = useState(""),
    [q, filter] = useState("");
  const [page, setPage] = useState(0),
    [adding, add] = useState(false);
  const [entry, select] = useState<Entry>(),
    [tool, runTool] = useState<Item>();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      filter(text.trim().slice(0, 140));
      setPage(0);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [text]);
  const data = useDirectory<{ items: Entry[]; more: boolean }>(
    root +
      "?view=" +
      mode +
      "&limit=40&offset=" +
      40 * page +
      "&q=" +
      encodeURIComponent(q),
  );
  const result = data.data;
  function tab(key: string) {
    setMode(key as Mode);
    setPage(0);
    change("");
    filter("");
  }
  function launch(item: Item) {
    const type = entry?.kind;
    select(undefined);
    if (type === "tool") runTool(item);
    else
      h.open(type === "assistant" ? "assistantUse" : "templateUse", {
        o: item,
      });
  }
  return (
    <section className="stack studioLibrary releaseCatalog">
      <div className="row">
        <Icon
          label={t("Zurück zur Bibliothek", "Back to library")}
          onClick={close}
        >
          <ArrowLeft />
        </Icon>
        <h3 className="grow">{t("Erweiterungen", "Extensions")}</h3>
        {h.can("share") && (
          <button onClick={() => add(true)}>
            <Plus />
            {t("Einreichen", "Submit")}
          </button>
        )}
      </div>
      <Tabs
        tabs={{
          catalog: t("Geprüfte Galerie", "Reviewed gallery"),
          manage: t("Prüfung und Verlauf", "Reviews and history"),
        }}
        change={tab}
        value={mode}
      />
      <div className="formbar">
        <Find
          value={text}
          onChange={change}
          placeholder={t("Erweiterungen suchen", "Search extensions")}
        />
        <Icon
          label={t("Aktualisieren", "Refresh")}
          onClick={() => void invalidate(root)}
        >
          <RefreshCw />
        </Icon>
      </div>
      {data.error ? (
        <Issue error={data.error} retry={data.refetch} />
      ) : !result ? (
        <Busy />
      ) : !result.items.length ? (
        <Empty
          icon={ShieldCheck}
          title={
            q
              ? t("Keine Treffer", "No matches")
              : mode === "catalog"
                ? t("Keine geprüften Erweiterungen", "No reviewed extensions")
                : t("Keine Einreichungen", "No submissions")
          }
        >
          <p>
            {mode === "catalog"
              ? t(
                  "Hier erscheinen freigegebene Versionen, für die du alle nötigen Rechte besitzt.",
                  "This lists reviewed versions for which you have the required permissions.",
                )
              : t(
                  "Neue Versionen brauchen eine eigene Prüfung.",
                  "Each new version needs a separate review.",
                )}
          </p>
        </Empty>
      ) : (
        <div className="dataList">
          {result.items.map((o) => (
            <div className="entry" key={o.id}>
              <button
                className="grow quiet studioOpen"
                type="button"
                onClick={() => select(o)}
              >
                {kindIcon(o.kind)}
                <span className="entryName">
                  <strong>
                    {o.name || label(o.kind)} · v{o.rev}
                  </strong>
                  {o.description && <small>{o.description}</small>}
                  <small>
                    {o.name && label(o.kind) + " · "}
                    {o.problem
                      ? t("Erneute Prüfung nötig", "Review needed")
                      : states()[o.state]}{" "}
                    · {date(o.ended || o.published || o.created)}
                  </small>
                </span>
                <ChevronRight />
              </button>
            </div>
          ))}
        </div>
      )}
      {(page > 0 || result?.more) && (
        <div className="formbuttons">
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            {t("Zurück", "Back")}
          </button>
          <button disabled={!result?.more} onClick={() => setPage(page + 1)}>
            {t("Weiter", "Next")}
          </button>
        </div>
      )}
      {adding && (
        <Submit
          close={() => add(false)}
          done={() => {
            add(false);
            tab("manage");
          }}
        />
      )}
      {entry && (
        <Details
          entry={entry}
          mode={mode}
          close={() => select(undefined)}
          run={launch}
        />
      )}
      {tool && <ToolRun tool={tool} close={() => runTool(undefined)} />}
    </section>
  );
}

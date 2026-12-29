import {
  memo,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import "./memoryIntent.css";
import Playback from "./Playback";
import { AnswerProgress, codeFenceOpen } from "./AnswerActivity";
import { ActivityFacts } from "./ActivityFacts";
import { ComparisonChoice, type ChooseAnswer } from "./Comparison";
import GeneratedFile, { DraftPreview, outputFiles } from "./GeneratedFile";
import { useDeniedFiles } from "./FileAccess";
import {
  BookmarkCheck,
  Check,
  Copy,
  Ellipsis,
  Download,
  FileCode2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Volume2,
  GitBranch,
  Pencil,
  ThumbsUp,
  ThumbsDown,
  Info,
  Layers,
  ExternalLink,
  ArrowUpRight,
  PanelRightOpen,
  CircleStop,
} from "lucide-react";
import {
  type Msg,
  type Ref,
  type Obj,
  call,
  del,
  good,
  fail,
  post,
  region,
  t,
  invalidate,
  readableState,
  saveText,
  date,
  run,
} from "./api";
import { Icon, Issue, Action, Drop } from "./ui";
import { FileTag } from "./FileTag";
import { useHub, descend, siblingsFor } from "./state";
import { newTurn, useStreamText } from "./streamMotion";
import { ResearchActivity } from "./Research";
import DocumentSources from "./DocumentSources";

export async function copy(text: string) {
  await navigator.clipboard.writeText(text);
  good(t("Kopiert", "Copied"));
}
let readyRenderer: typeof import("./Rich").Render | undefined;
const loadRenderer = () =>
  import("./Rich").then((m) => {
    readyRenderer = m.Render;
    return { default: m.Render };
  });
const Render = lazy(loadRenderer);
// Let the request and its renderer load concurrently. On a cold connection
// an already running status is preferable to raw Markdown or fenced input
// flashing for a moment before being replaced with a different layout.
function usePendingRenderer(live: boolean) {
  const [pending, setPending] = useState(() => live && !readyRenderer);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    const settled = () => {
      if (active) setPending(false);
    };
    void loadRenderer().then(settled, settled);
    return () => {
      active = false;
    };
  }, [pending]);
  return live && pending;
}
// Only a single, unambiguous paragraph. Punctuation used for URLs, lists,
// escapes, HTML, entities, math, citations and GFM never takes this path.
const plainLine = /^\p{L}[\p{L}\p{N}\u0300-\u036f ,!?;:'"…„“”‘’»«–—-]*\.?$/u;
export function simpleParagraph(text: string) {
  return text.length < 800 && !text.endsWith(" ") && plainLine.test(text);
}
export const Rich = memo(function Rich(props: {
  text: string;
  cite?: (i: number, occurrence: number) => void;
  evidenceOnly?: boolean;
  streaming?: boolean;
  outline?: boolean;
}) {
  // Keep the existing Markdown tree when a live answer finishes, including
  // any selection the reader already made during playback.
  const [history] = useState(!props.streaming);
  const Component = readyRenderer ?? Render;
  if (history && !props.streaming && !props.cite && simpleParagraph(props.text))
    return (
      <div className="prose">
        <p>{props.text}</p>
      </div>
    );
  return (
    <Suspense
      fallback={
        <div className="prose" style={{ whiteSpace: "pre-wrap" }}>
          {props.text}
        </div>
      }
    >
      <Component {...props} />
    </Suspense>
  );
});
export { FileTag };
function OutputNotice({ m, resume }: { m: Msg; resume?: () => void }) {
  const { meta } = m;
  const clipped =
    meta.outputLimited ||
    ["length", "max_tokens", "max_output_tokens", "MAX_TOKENS"].includes(
      meta.finish,
    );
  if (!clipped || !m.text.trim() || meta.edit || m.state !== "interrupted")
    return meta.error ? <Issue error={meta.error} /> : null;
  const reason = meta.origin?.origin?.max_tokens;
  const limit = meta.origin?.settings?.max_tokens;
  return (
    <div className="outputNotice">
      <span role="status">
        {reason === "quota"
          ? t("Verfügbares Kontingent erreicht", "Available quota reached")
          : reason === "context"
            ? t("Kontextfenster ausgeschöpft", "Context window full")
            : t("Ausgabelimit erreicht", "Output limit reached")}
        {Number.isInteger(limit) &&
          " · " + limit.toLocaleString(region) + " Tokens"}
      </span>
      {resume && (
        <button type="button" className="quiet" onClick={resume}>
          <ArrowUpRight aria-hidden="true" />
          {t("Weiterschreiben", "Continue writing")}
        </button>
      )}
    </div>
  );
}
// A chat carries references, not a second copy of the user's preference.
// Resolve the exact, still-current automatic entry with one shared read.
function SavedPreference({ id, revision }: { id: string; revision: number }) {
  const h = useHub();
  const { data: entry, isError } = useQuery({
    queryKey: ["memory", h.user.id, "notices"],
    queryFn: ({ signal }) => call<Obj[]>("memory", "GET", undefined, signal),
    staleTime: 0,
    gcTime: 0,
    select: (entries) =>
      entries.find(
        (x) =>
          x.id === id && x.updated === revision && x.status === "automatic",
      ),
  });
  if (!entry || isError) return null;
  return (
    <div className="memoryNotice memorySaved">
      <div role="status" aria-atomic="true" className="memoryReceipt">
        <small>
          <BookmarkCheck aria-hidden="true" />
          {t("Persönliche Präferenz gespeichert", "Personal preference saved")}
          {entry.paused && t(" · Pausiert", " · Paused")}
        </small>
        <span dir="auto">{entry.text}</span>
      </div>
      <div className="memoryNoticeActions">
        <Action
          className="link"
          onRun={async () => {
            try {
              await del("memory/" + id + "?base=" + revision);
              good(t("Präferenz entfernt", "Preference removed"));
            } finally {
              await invalidate("memory", "chats");
            }
          }}
        >
          {t("Rückgängig", "Undo")}
        </Action>
        <button
          type="button"
          className="link"
          onClick={() => h.open("memory", { focus: id })}
        >
          {t("Verwalten", "Manage")}
        </button>
      </div>
    </div>
  );
}
// A file answer may become unavailable after a project grant is revoked.
// Show actions only while at least one of its outputs can still be opened.
function OutputActions({ m, children }: { m: Msg; children: ReactNode }) {
  const h = useHub();
  const denied = useDeniedFiles(h.user.id);
  return outputFiles(m).some((file) => !denied(file)) ? children : null;
}

// A long transcript can have hundreds of identical closed menus. The
// accessible button opens its own full menu on the very first interaction.
function HistoryMenu({ items }: Pick<ComponentProps<typeof Drop>, "items">) {
  const [open, setOpen] = useState<boolean>();
  if (open !== undefined)
    return <Drop items={items} open={open} onOpenChange={setOpen} />;
  return (
    <Icon
      label={t("Mehr", "More")}
      aria-haspopup="menu"
      aria-expanded={false}
      onClick={() => setOpen(true)}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setOpen(true);
        }
      }}
    >
      <Ellipsis />
    </Icon>
  );
}

export function Answer({
  m,
  redo,
  edit,
  stop,
  resume,
  researchAgain,
  comparison,
}: {
  m: Msg;
  redo: (m: Msg, mid?: string, exclude?: string[]) => void;
  edit: (m: Msg) => void;
  stop: (id: string) => void;
  resume?: () => void;
  researchAgain?: (text: string, questions: string[], search: Obj) => void;
  comparison?: ChooseAnswer;
}) {
  const h = useHub(),
    msgs = h.chat?.messages || [];
  const { siblings, idx } = siblingsFor(msgs, m);
  const More = msgs.length > 100 ? HistoryMenu : Drop;
  const me = m.role === "user",
    busy = ["waiting", "running"].includes(m.state),
    meta = m.meta;
  const generated =
    !me &&
    m.state === "done" &&
    (!!meta.generated ||
      (Array.isArray(meta.outputs) && meta.outputs.length > 0));
  const preparing = !me && busy && !!meta.generate;
  const [arrived] = useState(() => newTurn(m.id));
  const cold = usePendingRenderer(
    !me &&
      !preparing &&
      !generated &&
      !meta.edit &&
      (busy || (m.state === "done" && arrived)),
  );
  const text = useStreamText(
    generated || preparing || cold ? { ...m, text: "" } : m,
    busy,
  );
  const revealing = !me && !generated && (busy || text.length < m.text.length);
  const code = useMemo(
    () => !me && busy && !preparing && !meta.edit && codeFenceOpen(m.text),
    [me, busy, preparing, meta.edit, m.text],
  );
  const pendingText =
    revealing &&
    !meta.proposal &&
    (preparing || !!meta.edit || !/\S/u.test(text));
  const activeStage =
    pendingText ||
    (revealing && !meta.proposal && (busy || meta.steps?.length > 0));
  const own = m.owner === h.user.id;
  const personal =
    me &&
    own &&
    (meta.memorySaved || meta.memoryOffer) &&
    h.can("memory") &&
    h.chat?.id === m.chat &&
    h.chat.owner === h.user.id &&
    !h.chat.project &&
    !h.chat.expires &&
    !h.temp &&
    !meta.omitFromContext;
  const act = h.chat?.editable;
  const f = (v: number) =>
    run(async () => {
      await post("messages/" + m.id + "/feedback", {
        value: meta.feedback === v ? 0 : v,
      });
      await invalidate("chats");
    });
  const files = (meta.context || []).filter((x: Obj) => x.kind === "file");
  const canRetry =
    act &&
    (!comparison || h.catalogReady) &&
    (!generated || (h.can("office") && h.can("upload")));
  const retryOriginal =
    canRetry &&
    (!comparison ||
      h.catalog.models.some(
        (x) => x.id === m.model && (!h.local || !x.external),
      ));
  // Generated answers contain the source document in m.text. Never expose
  // that internal payload via clipboard, speech or the Markdown commands.
  const tools =
    !busy && !revealing && (generated || !!m.text) ? (
      <>
        {!generated && (
          <Icon
            label={t("Kopieren", "Copy")}
            onClick={() => run(() => copy(m.text))}
          >
            <Copy />
          </Icon>
        )}
        {me ? (
          act && (
            <Icon
              label={t("Frage bearbeiten", "Edit question")}
              onClick={() => edit(m)}
            >
              <Pencil />
            </Icon>
          )
        ) : (
          <>
            {!generated && h.can("voice") && (
              <Icon
                label={t("Vorlesen", "Read aloud")}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("bob:read", { detail: m }),
                  )
                }
              >
                <Volume2 />
              </Icon>
            )}
            {own && act && (
              <>
                <Icon
                  aria-pressed={meta.feedback === 1}
                  className={meta.feedback === 1 ? "active" : ""}
                  label={t("Hilfreich", "Helpful")}
                  onClick={() => f(1)}
                >
                  <ThumbsUp />
                </Icon>
                <Icon
                  aria-pressed={meta.feedback === -1}
                  className={meta.feedback === -1 ? "active" : ""}
                  label={t("Nicht hilfreich", "Not helpful")}
                  onClick={() => f(-1)}
                >
                  <ThumbsDown />
                </Icon>
              </>
            )}
            {retryOriginal && (
              <Icon
                label={t("Erneut erzeugen", "Regenerate")}
                onClick={() => redo(m)}
              >
                <RotateCcw />
              </Icon>
            )}
            <More
              items={[
                {
                  icon: Info,
                  label: t("Verwendeter Kontext", "Context used"),
                  click: () =>
                    h.open("context", {
                      m: generated ? { ...m, text: "" } : m,
                      redo,
                    }),
                },
                act &&
                  !comparison && {
                    icon: GitBranch,
                    label: t("Hier fortsetzen", "Continue here"),
                    click: () => h.branch(m.id),
                  },
                ...h.catalog.models
                  .filter(
                    (x) =>
                      canRetry && x.id !== m.model && (!h.local || !x.external),
                  )
                  .map((x) => ({
                    icon: RotateCcw,
                    label: x.name,
                    hint: x.provider,
                    click: () => redo(m, x.id),
                  })),
                !generated && {
                  icon: FileCode2,
                  label: t("Als Dokument öffnen", "Open as document"),
                  click: () => h.open("code", { src: m.text, lang: "md" }),
                },
                !generated && {
                  icon: Download,
                  label: t("Als Markdown speichern", "Save Markdown"),
                  click: () => saveText(m.text, "Chatbob.md"),
                },
              ]}
            />
          </>
        )}
      </>
    ) : null;
  return (
    <article
      id={"msg-" + m.id}
      tabIndex={-1}
      className={
        "msg " +
        (me ? "question" : "reply") +
        (arrived ? " arrive" : "") +
        (revealing ? " revealing" : "") +
        (pendingText ? " awaitingText" : revealing ? " startingAnswer" : "")
      }
      aria-label={
        me
          ? t("Frage", "Question")
          : meta.origin?.model || t("Antwort", "Answer")
      }
    >
      {meta.files?.length > 0 && (
        <div className="row wrap end">
          {meta.files.map((file: Ref) => (
            <FileTag key={file.id} file={file} />
          ))}
        </div>
      )}
      {me && own && meta.omitFromContext === 1 && (
        <small>
          {t("Vom KI-Kontext ausgeschlossen", "Excluded from AI context")}
        </small>
      )}
      {!me && (
        <div className={"from" + (comparison ? " showModel" : "")}>
          <strong>{meta.origin?.model || "Chatbob"}</strong>
          {meta.origin?.provider &&
            meta.origin.provider !== meta.origin.model && (
              <span>{meta.origin.provider}</span>
            )}
          {busy && !activeStage && (
            <span role="status" className="srText">
              {readableState(m.state)}
            </span>
          )}
          {comparison && busy && (
            <Icon label={t("Stoppen", "Stop")} onClick={() => stop(m.id)}>
              <CircleStop />
            </Icon>
          )}
        </div>
      )}
      {!me && (
        <AnswerProgress
          key={m.id}
          meta={meta}
          dock={preparing || meta.liveTarget ? h.liveId === m.id : undefined}
          active={
            activeStage &&
            meta.events?.at(-1)?.packet?.research?.status !== "paused"
          }
          code={code}
        >
          <ActivityFacts m={m} />
        </AnswerProgress>
      )}
      {!me && <ResearchActivity m={m} researchAgain={researchAgain} />}
      {!me &&
        busy &&
        own &&
        (preparing || meta.liveTarget) &&
        h.liveId !== m.id && (
          <button
            className="quiet liveOpen"
            type="button"
            onClick={() => h.watchDraft(m)}
          >
            <Layers />
            {t("Live-Entwurf öffnen", "Open live draft")}
          </button>
        )}
      {me ? (
        <>
          <div className="bubble">{m.text}</div>
          {personal && meta.memorySaved && (
            <SavedPreference
              id={meta.memorySaved}
              revision={meta.memorySavedBase}
            />
          )}
          {personal &&
            meta.memoryOffer &&
            ["ask", "auto"].includes(h.user.prefs.memoryMode) && (
              <div className="memoryNotice memoryOffer">
                <small>
                  {t(
                    "Als persönliche Präferenz übernehmen?",
                    "Save as a personal preference?",
                  )}
                </small>
                <Action
                  className="link"
                  onRun={async () => {
                    const preview = await call<{ text: string }>(
                      "memory-offers/" + m.id + "/preview",
                    );
                    const o =
                      meta.memoryOffer === "new"
                        ? undefined
                        : (await call<Obj[]>("memory")).find(
                            (x) =>
                              x.id === meta.memoryOffer &&
                              x.updated === meta.memoryOfferBase,
                          );
                    if (meta.memoryOffer !== "new" && !o) {
                      await invalidate("memory", "chats");
                      throw new Error(
                        t(
                          "Die Erinnerung hat sich geändert. Bitte prüfe den aktuellen Eintrag.",
                          "This memory has changed. Check the current entry.",
                        ),
                      );
                    }
                    h.open("memory", {
                      o,
                      text: preview.text,
                      source: m.chat,
                      message: m.id,
                    });
                  }}
                >
                  {t("Prüfen", "Review")}
                </Action>
                <Action
                  className="link"
                  onRun={async () => {
                    await post("memory-offers/" + m.id + "/dismiss");
                    await invalidate("chats");
                  }}
                >
                  {t("Nein", "No")}
                </Action>
              </div>
            )}
        </>
      ) : generated ? (
        <GeneratedFile m={m} />
      ) : preparing ? (
        h.liveId !== m.id && <DraftPreview m={m} />
      ) : meta.proposalState ? (
        <div className="stack tight">
          {meta.proposalState === "accepted" ? (
            <>
              <p>
                {meta.acceptedTargets < meta.proposedTargets
                  ? t(
                      `${meta.acceptedTargets} von ${meta.proposedTargets} Änderungen gespeichert`,
                      `${meta.acceptedTargets} of ${meta.proposedTargets} changes saved`,
                    )
                  : t("Änderungen gespeichert", "Changes saved")}{" "}
                · v{meta.acceptedRev}
              </p>
              {files[0] && (
                <button
                  onClick={() =>
                    h.show({ ...files[0], rev: meta.acceptedRev } as Ref)
                  }
                >
                  <Layers />
                  {t("Version öffnen", "Open version")}
                </button>
              )}
            </>
          ) : (
            <p>
              {meta.proposalState === "copied"
                ? t(
                    "Als separate Kopie gespeichert.",
                    "Saved as a separate copy.",
                  )
                : meta.proposalState === "rejected"
                  ? t("Vorschlag verworfen.", "Proposal discarded.")
                  : t(
                      "Der Vorschlag ist überholt.",
                      "The proposal is outdated.",
                    )}
            </p>
          )}
        </div>
      ) : meta.proposal ? (
        <div className="stack tight">
          <p>
            {t(
              "Der Änderungsvorschlag liegt als Entwurf vor. Das Original ist unverändert.",
              "The proposed edit is a draft. The original is unchanged.",
            )}
          </p>
          <button
            onClick={() =>
              h.show({ ...files[0], proposal: meta.proposal } as Ref)
            }
          >
            <Layers />
            {t("Änderungen prüfen", "Review changes")}
          </button>
        </div>
      ) : meta.edit || cold || (!text && !busy) ? null : (
        <Rich
          text={text}
          streaming={revealing}
          outline
          evidenceOnly={
            !!(
              meta.sources?.length ||
              meta.events?.at(-1)?.packet?.sources?.length
            )
          }
          cite={
            meta.sources?.length && Array.isArray(meta.citations)
              ? (index, occurrence) => {
                  if (index >= 0 && meta.sources[index])
                    h.open("sources", { m, index, occurrence, researchAgain });
                }
              : undefined
          }
        />
      )}
      <OutputNotice
        m={m}
        resume={act && own && !revealing ? resume : undefined}
      />
      {!generated && meta.heard !== undefined && <Playback m={m} />}
      {!meta.error && m.state !== "done" && !busy && (
        <small>{readableState(m.state)}</small>
      )}
      {files.length > 0 && (
        <div className="sources">
          {files.map((x: Obj, i: number) => (
            <DocumentSources
              key={x.id + "-" + x.rev + "-" + i}
              message={m.state === "done" && own ? m.id : undefined}
              file={x}
              text={m.text}
            />
          ))}
        </div>
      )}
      {meta.sources?.length > 0 && (
        <div className="sources">
          {meta.sources.map((s: Obj, i: number) => (
            <button
              key={i}
              onClick={() => h.open("sources", { m, index: i, researchAgain })}
            >
              [{i + 1}] {s.title?.slice(0, 42)}
              <ExternalLink />
            </button>
          ))}
        </div>
      )}
      <div
        className="msgActions"
        data-model={!me && !revealing ? meta.origin?.model : undefined}
      >
        {siblings.length > 1 && !comparison && (
          <div className="row">
            <Icon
              label={t("Vorheriger Zweig", "Previous branch")}
              disabled={idx === 0}
              onClick={() => h.branch(descend(msgs, siblings[idx - 1]))}
            >
              <ChevronLeft />
            </Icon>
            <small>
              {idx + 1} / {siblings.length}
            </small>
            <Icon
              label={t("Nächster Zweig", "Next branch")}
              disabled={idx === siblings.length - 1}
              onClick={() => h.branch(descend(msgs, siblings[idx + 1]))}
            >
              <ChevronRight />
            </Icon>
          </div>
        )}
        {generated && tools ? (
          <OutputActions m={m}>{tools}</OutputActions>
        ) : (
          tools
        )}
        {!busy && !me && !generated && !m.text && act && (
          <button className="link" onClick={() => redo(m)}>
            <RotateCcw />
            {t("Erneut versuchen", "Retry")}
          </button>
        )}
      </div>
      {comparison && !busy && <ComparisonChoice m={m} select={comparison} />}
    </article>
  );
}

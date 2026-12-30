import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  lazy,
  Suspense,
} from "react";
import {
  ArrowUp,
  ArrowDown,
  BookOpen,
  AudioLines,
  ChevronDown,
  Check,
  Plus,
  Globe,
  Lock,
  Mic,
  PanelLeft,
  FilePlus2,
  Upload,
  Folder,
  Share2,
  Square,
  Search,
  MessageCircleDashed,
  FileChartColumn,
  FileText,
  Library,
  UserRound,
  FlaskConical,
  ImagePlus,
  Clipboard,
  ScanLine,
  Cloud,
  Lightbulb,
  PenLine,
  Settings2,
  X,
  ChevronRight,
  Sparkles,
  Camera,
  PanelRightOpen,
} from "lucide-react";
import { useHub, lineage } from "./state";
import { itemOptions } from "./Workspace";
import { Busy, Drop, Icon, Modal, Action, Field } from "./ui";
import { BudgetIssue, BudgetWarnings } from "./BudgetNotice";
import {
  type Msg,
  type Obj,
  type Ref,
  type Chat,
  type Item,
  type Model,
  ApiError,
  acceptsImages,
  call,
  post,
  patch,
  run,
  t,
  good,
  url,
  fail,
  cache,
  id,
  invalidate,
  useData,
} from "./api";
import { FileTag, Answer } from "./Answer";
import { useComparison, ComparisonHeader } from "./Comparison";
import { DeliveryError, useChatDelivery } from "./chatDelivery";
import { useComposerDraft } from "./useComposerDraft";
import { useComposerLayout } from "./useComposerLayout";
import { useReferences } from "./ReferenceMenu";
import {
  FileProgress,
  sendFile,
  readyState,
  type UploadProgress,
} from "./FileUpload";
import { ProtectedPreview } from "./ProtectedPreview";
import { bindOriginals, bindSave } from "./officeImportSlot";
import { outputFiles } from "./GeneratedFile";
import { editTarget, readTarget } from "./fileFollowUp";
import {
  officeSelection,
  requestedTaskLocation,
  referencedAnchor,
  spokenTarget,
} from "./officeSelection";
import { isMemoryRequest } from "./memoryIntent";
import { isTaskRequest } from "./taskSchedule";
import {
  reviewFile,
  selectionRequest,
  taskSource,
  watchIntent,
} from "./taskIntent";
import { AnswerActivity } from "./AnswerActivity";
import "./chat.css";
import { ModelMenu, PlusMenu, Transfer } from "./ComposerMenus";
import { markTurn, reduceMotion, useFollow } from "./streamMotion";
import { watchMessage } from "./messageStream";
import "./conversation.css";
import { Radio } from "lucide-react";
const Voice = lazy(() => import("./Voice"));
const Realtime = lazy(() => import("./Realtime"));

const active = (m: Msg) => ["waiting", "running"].includes(m.state);
export function Streaming({ m }: { m: Msg }) {
  const [disconnected, reconnect] = useState(false);
  useEffect(() => {
    const key = "chats/" + m.chat;
    return watchMessage(
      url("messages/" + m.id + "/events?delta=1&after=" + m.seq),
      m,
      (newer) => {
        cache.setQueryData<Chat>([key], (old) => {
          if (!old) return old;
          const index = old.messages.findIndex((x) => x.id === m.id);
          if (index < 0) return old;
          const cached = old.messages[index];
          if (
            !active(cached) ||
            (cached.seq > newer.seq && newer.state !== "restricted")
          )
            return old;
          const messages = old.messages.slice();
          messages[index] = newer;
          return { ...old, messages };
        });
        if (!active(newer)) {
          void invalidate("items");
          window.dispatchEvent(new CustomEvent("bob:done", { detail: newer }));
        }
      },
      () => void invalidate("chats", "boot", "catalog"),
      () => void invalidate(key),
      reconnect,
    );
  }, [m.id]);
  return disconnected ? (
    <div className="responseReconnect" role="status">
      <Cloud aria-hidden="true" />
      {t(
        "Verbindung unterbrochen. Dieselbe Antwort wird wieder geladen.",
        "Connection lost. Reconnecting to the same reply.",
      )}
    </div>
  ) : null;
}
function ComposerTag({ name, clear }: { name: string; clear: () => void }) {
  return (
    <button className="chip" onClick={clear}>
      {name}
      <X />
    </button>
  );
}
function Header() {
  const h = useHub();
  return (
    <header className="chatHead">
      {h.mobile && (
        <Icon
          label={t("Navigation öffnen", "Open navigation")}
          onClick={h.showNav}
        >
          <PanelLeft />
        </Icon>
      )}
      {h.mobile && !h.cid && !h.project && (
        <b className="mobileWordmark">{h.boot.name}</b>
      )}
      {h.project && (
        <button className="quiet path" onClick={() => h.go("projects")}>
          <Folder />
          <span className="ellipsis">{h.project.name}</span>
        </button>
      )}
      <span className="headTitle ellipsis">{h.chat?.name}</span>
      <div className="headActions">
        {!h.cid && !h.project && (
          <Icon
            label={t("Temporärer Chat", "Temporary chat")}
            aria-pressed={h.temp}
            className={h.temp ? "active" : ""}
            onClick={() => h.setTemp(!h.temp)}
          >
            <MessageCircleDashed />
          </Icon>
        )}
        {!h.cid && (
          <Icon
            label={t("Nur lokal", "Local only")}
            aria-pressed={h.local}
            className={h.local ? "active" : ""}
            onClick={() => h.setLocal(!h.local)}
            disabled={!!h.project?.local}
          >
            <Lock />
          </Icon>
        )}
        {h.chat && !h.temp && h.can("share") && h.chat.owner === h.user.id && (
          <Icon
            label={t("Teilen", "Share")}
            onClick={() => h.open("share", { o: h.chat })}
          >
            <Share2 />
          </Icon>
        )}
        {h.chat && !h.temp && h.chat.kind === "chat" && (
          <Drop align="end" items={itemOptions(h, h.chat)} />
        )}
        {h.temp && h.chat && (
          <button onClick={() => h.open("keep", { o: h.chat })}>
            {t("Übernehmen", "Keep")}
          </button>
        )}
      </div>
    </header>
  );
}

type Attachment = Ref &
  UploadProgress & {
    file?: File;
    error?: string;
    readiness?: string;
    uploaded?: boolean;
  };
function draftAttachments(files: Attachment[]) {
  // Keep the count of unresolved uploads without persisting the filename, bytes
  // or an expired grant. A restored message can't silently omit an attachment.
  return {
    files: files
      .filter((x) => x.rev > 0)
      .map(({ id, rev, anchor, uploaded }) => ({
        id,
        rev,
        anchor,
        ...(uploaded && { uploaded: true }),
      })),
    ...(files.length > 0 && { expectedFiles: files.length }),
  };
}
function draftRefs(files: Attachment[], edit: boolean, inherit: boolean) {
  return JSON.stringify([draftAttachments(files), edit, inherit]);
}
function restoreAttachments(draft: Obj): Attachment[] {
  const files: Attachment[] = Array.isArray(draft.files) ? draft.files : [];
  const expected = Number.isSafeInteger(draft.expectedFiles)
    ? Math.min(25, draft.expectedFiles)
    : files.length;
  const missing = Array.from(
    { length: Math.max(0, expected - files.length) },
    (_, i) => ({
      id: id(),
      name: t("Anhang ", "Attachment ") + (files.length + i + 1),
      rev: 0,
      error: t(
        "Nicht verfügbar. Datei erneut auswählen.",
        "Unavailable. Choose the file again.",
      ),
    }),
  );
  return [...files, ...missing];
}
type SendOpts = {
  text?: string;
  parent?: string | null;
  regenerate?: string;
  continuation?: boolean;
  files?: Ref[];
  model?: string;
  exclude?: string[];
  voice?: boolean;
  skip?: boolean;
  research?: string[];
  mode?: string;
  search?: Obj;
};
export function ChatView() {
  const h = useHub();
  const [text, type] = useState(""),
    [attachments, files] = useState<Attachment[]>([]),
    [edit, setEdit] = useState(false);
  const [mode, setMode] = useState(h.user.prefs.mode || "auto"),
    [webChoice, setWeb] = useState<string>();
  const web =
    h.can("web") &&
    h.catalog.services.search &&
    !h.local &&
    !h.project?.meta.isolated
      ? (webChoice ??
        h.user.prefs.web ??
        (h.catalog.services.search.builtin ? "auto" : "off"))
      : "off";
  const [busy, sending] = useState(false),
    [error, setError] = useState<string | ApiError>(""),
    [pending, approve] = useState<Obj>();
  const [drag, dragging] = useState(false),
    [editing, editParent] = useState<string | null>(),
    [next, queue] = useState(false);
  const [voice, listen] = useState(""),
    [ready, loaded] = useState(false);
  const box = useRef<HTMLDivElement>(null),
    from = useRef<number | null>(null);
  const [direct, conversation] = useState(false);
  const [params, options] = useState<Obj>({}),
    [queuedModel, queued] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null),
    upload = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null),
    scroller = useRef<HTMLDivElement>(null);
  const current = useRef(h),
    draftRevision = useRef(0),
    wasEmpty = useRef(true),
    sendGuard = useRef(false),
    voiceTrust = useRef(""),
    voiceEpoch = useRef(0);
  current.current = h;
  const msgs = h.chat?.messages || [],
    leaf = h.leaf || h.chat?.meta.leaf || msgs.at(-1)?.id,
    path = lineage(msgs, leaf);
  // Keep the accepted question and its response slot visible between the
  // signed send receipt and the first authorized chat snapshot. Display
  // only. Never insert provisional messages in the cache or model history.
  const [receiptView, displayReceipt] = useState<{
    actor: string;
    chat: string;
    answer: string;
    parent?: string;
    retry?: string;
    text: string;
  }>();
  const arriving =
    receiptView &&
    receiptView.actor === h.user.id &&
    receiptView.chat === h.cid &&
    receiptView.answer === leaf &&
    h.page === "chat" &&
    !path.length
      ? receiptView
      : undefined;
  useLayoutEffect(() => {
    if (receiptView && !arriving) displayReceipt(undefined);
  }, [receiptView, arriving]);
  const displayed = arriving
    ? lineage(msgs, arriving.retry || arriving.parent)
    : path;
  const activeMsgs = msgs.filter((m) => active(m) && m.owner === h.user.id);
  const working = activeMsgs.length > 0,
    empty = !h.cid,
    selected = h.catalog.models.find((x) => x.id === h.model);
  const { bottom, near, scroll, latest } = useFollow(
    scroller,
    h.cid,
    leaf,
    !!h.chat,
  );
  const previousAnswer = [...path]
    .reverse()
    .find((m) => m.role === "assistant");
  const voiceRoute = Array.from(
    new Set(
      [h.catalog.services.stt, selected, h.catalog.services.tts]
        .filter(Boolean)
        .map(
          (x) =>
            x.provider +
            " · " +
            (x.external ? t("Extern", "External") : t("Lokal", "Local")),
        ),
    ),
  ).join(" → ");
  const firstName = h.user.name.trim().split(/\s+/)[0];
  const realtime =
    !!h.catalog.services.realtime && h.can("voice") && h.can("chat");
  const traditional = h.can("voice") && (!realtime || !!h.catalog.services.stt);
  const loadingChat = !!h.cid && h.chat?.id !== h.cid;
  const loadingComposer = loadingChat || !!arriving || !ready;
  const directBlocked =
    working ||
    busy ||
    !!pending ||
    !!h.dialog ||
    loadingComposer ||
    attachments.some((a) => !a.rev || !!a.error);
  const startDirect = () => {
    if (!directBlocked) {
      window.dispatchEvent(new Event("bob:hangup"));
      conversation(true);
    }
  };
  const comparison = useComparison(msgs, path.at(-1));
  const compare = comparison.visible;
  const switching = useRef<
    | {
        chat: string;
        answer: string;
        text: string;
        attachments: Attachment[];
        edit: boolean;
        inherit: boolean;
      }
    | undefined
  >(undefined);
  const slot =
    h.temp || (h.chat && !h.chat.editable) || loadingChat
      ? ""
      : "drafts/" +
        [
          h.chat?.project || h.project?.id || "home",
          h.cid || "new",
          leaf || "base",
        ].join(":");
  const [continueFiles, inherit] = useState(true);
  const delivery = useChatDelivery(
    h.user.id,
    h.temp ? "temporary." + (h.cid || "new") + "." + (leaf || "base") : slot,
    h.temp,
  );
  async function checkDelivery() {
    const receipt = delivery.unresolved;
    if (!receipt || sendGuard.current) return;
    sendGuard.current = true;
    sending(true);
    setError("");
    try {
      const result = await delivery.check(receipt);
      if (
        current.current.cid !== h.cid ||
        current.current.leaf !== h.leaf ||
        current.current.user.id !== h.user.id
      )
        return;
      if (!receipt.keep && receipt.version === draftRevision.current && slot) {
        latestDraft.current = null;
        void updateDraft(slot, {});
      }
      queue(false);
      h.started(result.chat, result.answers[0]);
      near(true);
    } catch (error) {
      if (current.current.cid === h.cid) setError((error as Error).message);
    } finally {
      sendGuard.current = false;
      sending(false);
    }
  }
  function chooseAnswer(answer: Msg, model: string) {
    if (busy || pending || loadingComposer || sendGuard.current) return;
    if (leaf !== answer.id && attachments.some((a) => !a.rev && !a.error)) {
      setError(
        t(
          "Bitte warte, bis die Anhänge hochgeladen sind.",
          "Please wait for the attachments to upload.",
        ),
      );
      return;
    }
    if (!comparison.choose(answer, model)) return;
    if (
      slot &&
      leaf !== answer.id &&
      editing === undefined &&
      (text || attachments.length)
    )
      switching.current = {
        chat: answer.chat,
        answer: answer.id,
        text,
        attachments,
        edit,
        inherit: continueFiles,
      };
    setError("");
    queue(false);
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }
  const [cursor, setCursor] = useState<ReturnType<typeof officeSelection>>();
  const refs = useReferences({
    input,
    text,
    change,
    setMode,
    disabled:
      loadingComposer ||
      busy ||
      !!pending ||
      !!h.dialog ||
      !!delivery.unresolved ||
      h.page !== "chat" ||
      !!voice ||
      direct,
    canSwitch:
      !h.temp &&
      !working &&
      !h.assistant &&
      !h.collection &&
      attachments.length === 0 &&
      editing === undefined,
  });
  useEffect(() => {
    const sync = () => {
      const current = officeSelection(h.doc);
      setCursor((prev) =>
        prev?.anchor === current?.anchor &&
        prev?.editable === current?.editable &&
        prev?.picked === current?.picked
          ? prev
          : current,
      );
    };
    sync();
    window.addEventListener("bob:office-cursor", sync);
    return () => window.removeEventListener("bob:office-cursor", sync);
  }, [h.doc]);
  function followUpFor(
    value: string,
    spoken = false,
  ): (Ref & { reading?: boolean }) | undefined {
    // A freshly created workbook is both open and attached. It is still
    // a single target. An explicit attachment selection takes precedence.
    const sameAttachment =
      attachments.length === 1 &&
      attachments[0].id === h.doc?.id &&
      attachments[0].rev === h.doc.rev &&
      !attachments[0].anchor &&
      !attachments[0].source;
    const upload =
      attachments.length === 1 &&
      attachments[0].uploaded &&
      !attachments[0].anchor &&
      !attachments[0].source &&
      !attachments[0].proposal
        ? attachments[0]
        : undefined;
    if (
      ((h.project || h.chat?.project || attachments.length) &&
        !sameAttachment &&
        !upload) ||
      h.collection ||
      h.assistant ||
      h.models.length !== 1 ||
      !h.can("office") ||
      editing !== undefined ||
      !continueFiles ||
      edit ||
      mode === "research"
    )
      return;
    if (!value.trim()) return;
    // An upload is an explicit attachment, never a request to change tabs.
    // Preserve unambiguous edit commands before the user opens a preview.
    if (upload && !sameAttachment)
      return spokenTarget(value, upload, { anchor: "", editable: true });
    const opened = h.doc;
    const selected = spoken ? officeSelection(opened) : cursor;
    if (opened && selected && (spoken || sameAttachment)) {
      return spokenTarget(value, opened, selected);
    }
    if (attachments.length || (opened && selected && !selected.editable))
      return;
    const options = [value, path, h.user.id, opened, outputFiles] as const;
    const target = editTarget(...options);
    if (target) {
      if (opened && selected) return spokenTarget(value, opened, selected);
      return { ...target, anchor: undefined };
    }
    if (!spoken) {
      const read = readTarget(...options);
      if (read)
        return {
          ...read,
          reading: true,
          anchor:
            opened && selected
              ? referencedAnchor(value, opened, selected)
              : undefined,
        };
    }
  }
  const inferred = followUpFor(text);
  function voiceEditTarget(value: string) {
    if (edit) return attachments.length === 1 ? attachments[0] : undefined;
    if (!h.doc || isTaskRequest(value) || isMemoryRequest(value, true)) return;
    return followUpFor(value, true);
  }
  const followUp =
    inferred && !isTaskRequest(text) && !isMemoryRequest(text, true)
      ? inferred
      : undefined;
  const previousFiles = (path
    .slice()
    .reverse()
    .find((x) => x.role === "user" && !x.meta.omitFromContext)?.meta.files ||
    []) as Ref[];
  const reuse =
    !attachments.length &&
    !followUp &&
    !h.assistant &&
    !h.collection &&
    editing === undefined &&
    continueFiles
      ? previousFiles.filter(
          (f) => !/[.](png|jpe?g|webp|wav|mp[34]|webm)$/i.test(f.name),
        )
      : [];
  const loadedSlot = useRef(""),
    lastSaved = useRef({ text: "", refs: "" }),
    latestDraft = useRef<null | { slot: string; payload: Obj }>(null);
  const drafts = useComposerDraft(h.user.id, slot);
  const { updateDraft } = drafts;
  const [compared, compareDrafts] = useState<{ slot: string; data: Obj }>();
  const uploadJobs = useRef(new Map<string, XMLHttpRequest>());
  useLayoutEffect(() => {
    if (
      h.page !== "chat" ||
      directBlocked ||
      next ||
      direct ||
      voice ||
      drafts.notice ||
      compared ||
      delivery.unresolved ||
      edit ||
      (h.chat && !h.chat.editable) ||
      uploadJobs.current.size
    )
      return;
    const stamp = draftRevision.current;
    const project = h.chat?.project || h.project?.id || null;
    function replace(source: Ref, copy: Item) {
      if (
        stamp !== draftRevision.current ||
        sendGuard.current ||
        uploadJobs.current.size ||
        (copy.project ?? null) !== project ||
        (!!copy.expires && !h.temp)
      )
        return false;
      const file = {
        id: copy.id,
        uploaded: (source as Attachment).uploaded && source.id === copy.id,
        rev: copy.rev,
        name: copy.name,
        ext: copy.meta.ext,
        readiness: readyState(copy),
      };
      draftRevision.current++;
      voiceTrust.current = "";
      files((old) =>
        old === attachments ? old.map((x) => (x === source ? file : x)) : old,
      );
      return true;
    }
    const releaseImport = bindOriginals(h.user.id, attachments, replace);
    const releaseSave =
      h.docView && editing === undefined
        ? bindSave(h.user.id, h.doc, attachments, replace)
        : undefined;
    return () => {
      releaseImport?.();
      releaseSave?.();
    };
  }, [
    h.page,
    h.docView,
    h.doc,
    editing,
    h.user.id,
    h.project?.id,
    h.chat?.project,
    h.chat?.editable,
    h.cid,
    h.temp,
    h.local,
    leaf,
    slot,
    attachments,
    text,
    edit,
    directBlocked,
    next,
    direct,
    voice,
    drafts.notice,
    compared,
    delivery.unresolved,
  ]);
  async function resolveDraft() {
    const data = await drafts.remote(slot);
    if (loadedSlot.current === slot) compareDrafts({ slot, data });
  }
  function chooseDraft(remote: Obj, mine: boolean) {
    if (!slot || compared?.slot !== slot || loadedSlot.current !== slot) return;
    compareDrafts(undefined);
    latestDraft.current = null;
    drafts.accept(slot, remote);
    if (mine) {
      void updateDraft(
        slot,
        text || attachments.length || !continueFiles
          ? {
              text,
              edit,
              ...draftAttachments(attachments),
              ...(!continueFiles && { continueFiles: false }),
            }
          : {},
      );
      return;
    }
    const restored = restoreAttachments(remote);
    lastSaved.current = {
      text: remote.text || "",
      refs: draftRefs(restored, !!remote.edit, remote.continueFiles !== false),
    };
    draftRevision.current++;
    type(remote.text || "");
    files(restored);
    setEdit(!!remote.edit);
    inherit(remote.continueFiles !== false);
    editParent(undefined);
  }
  const modes: Record<string, string> = {
    auto: "Auto",
    fast: t("Schnell", "Fast"),
    deep: t("Gründlich", "Thorough"),
    research: t("Recherche", "Research"),
    learn: t("Lernen", "Learn"),
    write: t("Schreiben", "Write"),
  };
  const supported =
    selected &&
    selected.effortSource !== "unsupported" &&
    ("reasoning_effort" in selected.params ||
      selected.effortSource === "airouter-docs");
  const help: Record<string, string> = {
    auto: t("Modellprofil unverändert", "Use model profile"),
    fast: t("Kurze, vollständige Antwort", "Brief, complete reply"),
    deep: supported
      ? t("Höherer Denkaufwand", "Higher reasoning effort")
      : t(
          "Volles Ausgabeprofil, kein Denkparameter",
          "Full output profile, no reasoning parameter",
        ),
    research: t("Plan mit Webquellen", "Plan with web sources"),
    learn: t("Übungen und Rückfragen", "Exercises and questions"),
    write: t("Stil und Zielgruppe", "Tone and audience"),
  };
  const trusted = (plan: Obj) =>
    JSON.stringify([
      plan.targets.map((x: Obj) => [
        x.id,
        x.rev,
        x.connection,
        x.connectionRev,
      ]),
      plan.project,
      plan.context.filter((x: Obj) => x.kind === "file"),
      plan.search,
    ]);
  function reset() {
    type("");
    files([]);
    setError("");
    setEdit(false);
    editParent(undefined);
    approve(undefined);
    queue(false);
    inherit(true);
    draftRevision.current++;
  }
  function change(s: string) {
    draftRevision.current++;
    type(s);
  }
  function add(file: Ref, isEdit = false) {
    draftRevision.current++;
    files((old) => [...old.filter((x) => x.id !== file.id), file]);
    setEdit(isEdit);
    setTimeout(() => input.current?.focus(), 20);
  }
  useEffect(() => {
    const a = (e: Event) => {
      const d = (e as CustomEvent).detail;
      add(d.file, d.edit);
      if (d.prompt)
        type((old: string) =>
          old.trim() ? old.trimEnd() + "\n" + d.prompt : d.prompt,
        );
    };
    const ins = (e: Event) => {
      draftRevision.current++;
      type((e as CustomEvent).detail);
      input.current?.focus();
    };
    const off = () => {
      voiceEpoch.current++;
      voiceTrust.current = "";
      listen("");
      approve((prev) => (prev?.voice ? undefined : prev));
    };
    const fresh = () => {
      reset();
      input.current?.focus();
    };
    window.addEventListener("bob:attach", a);
    window.addEventListener("bob:insert", ins);
    window.addEventListener("bob:new", fresh);
    window.addEventListener("bob:hangup", off);
    return () => {
      window.removeEventListener("bob:attach", a);
      window.removeEventListener("bob:insert", ins);
      window.removeEventListener("bob:new", fresh);
      window.removeEventListener("bob:hangup", off);
    };
  }, []);
  useLayoutEffect(() => {
    let valid = true;
    const carry = switching.current;
    switching.current = undefined;
    reset();
    for (const req of uploadJobs.current.values()) req.abort();
    uploadJobs.current.clear();
    loadedSlot.current = "";
    compareDrafts(undefined);
    lastSaved.current = { text: "", refs: draftRefs([], false, true) };
    if (!slot) {
      loaded(true);
      return;
    }
    loaded(false);
    const stamp = draftRevision.current;
    void drafts
      .open(slot)
      .then((d) => {
        if (!valid || stamp !== draftRevision.current) return;
        const restored = restoreAttachments(d);
        lastSaved.current = {
          text: d.text || "",
          refs: draftRefs(restored, !!d.edit, d.continueFiles !== false),
        };
        // Keep typed follow-ups on a branch switch without overwriting an
        // existing draft that belongs to the target branch.
        if (
          carry &&
          carry.chat === h.cid &&
          carry.answer === leaf &&
          !d.text &&
          !restored.length &&
          !d.edit &&
          d.continueFiles !== false
        ) {
          type(carry.text);
          files(carry.attachments);
          setEdit(carry.edit);
          inherit(carry.inherit);
        } else {
          type(d.text || "");
          files(restored);
          setEdit(!!d.edit);
          inherit(d.continueFiles !== false);
        }
        editParent(undefined);
        setError("");
      })
      .catch((err) => {
        if (valid && err.status !== 404) fail(err);
      })
      .finally(() => {
        if (valid) {
          loadedSlot.current = slot;
          loaded(true);
        }
      });
    return () => {
      valid = false;
      if (latestDraft.current?.slot === slot)
        void updateDraft(slot, latestDraft.current.payload);
      latestDraft.current = null;
    };
  }, [slot, h.temp]);
  useEffect(() => {
    if (
      !slot ||
      loadedSlot.current !== slot ||
      !ready ||
      h.temp ||
      busy ||
      (h.cid && !h.chat)
    )
      return;
    const payload =
      text || attachments.length || !continueFiles
        ? {
            text,
            edit,
            ...draftAttachments(attachments),
            ...(!continueFiles && { continueFiles: false }),
          }
        : {};
    const pendingDraft = { slot, payload };
    const refs = draftRefs(attachments, edit, continueFiles);
    if (refs === lastSaved.current.refs && text === lastSaved.current.text) {
      latestDraft.current = null;
      return;
    }
    latestDraft.current = pendingDraft;
    const flush = (leaving = false) => {
      // Discard only the submitted draft. The next "New chat" immediately
      // reuses the same server slot and must be writable without a cooldown.
      if (latestDraft.current === pendingDraft) {
        lastSaved.current = { text, refs };
        void updateDraft(slot, payload, leaving);
        latestDraft.current = null;
      }
    };
    // A changed file reference or a dismissed chip must survive a quick reload.
    // Upload byte counters aren't part of the persisted state.
    if (refs !== lastSaved.current.refs || !text) {
      flush();
      return;
    }
    const tid = setTimeout(() => flush(), 400);
    const leaving = () => flush(true);
    const hidden = () => {
      if (document.visibilityState === "hidden") leaving();
    };
    window.addEventListener("pagehide", leaving);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(tid);
      window.removeEventListener("pagehide", leaving);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [text, attachments, slot, edit, continueFiles, ready, busy]);
  useComposerLayout(
    box,
    input,
    text,
    slot || h.cid || "new",
    !pending && h.page === "chat" && (!h.chat || !!h.chat.editable),
  );
  useLayoutEffect(() => {
    if (from.current === null || !box.current || empty) return;
    const y = from.current - box.current.getBoundingClientRect().top;
    from.current = null;
    if (Math.abs(y) > 6 && !reduceMotion())
      box.current.animate(
        [
          { transform: "translateY(" + y + "px)" },
          { transform: "translateY(0)" },
        ],
        { duration: 390, easing: "cubic-bezier(.18,.8,.23,1)" },
      );
  }, [h.cid, empty]);
  useEffect(() => {
    if (h.anchor) return;
    if (!h.mobile) input.current?.focus();
  }, [h.cid, h.page]);
  useLayoutEffect(() => {
    if (!h.anchor || h.chat?.id !== h.cid || h.page !== "chat") return;
    const target = document.getElementById("msg-" + h.anchor.id);
    if (!target || !scroller.current?.contains(target)) return;
    near(false);
    // Let the modal return focus before moving it to the matched message.
    const frame = requestAnimationFrame(() => {
      target.focus({ preventScroll: true });
      target.scrollIntoView({
        block:
          target.offsetHeight > (scroller.current?.clientHeight || 0)
            ? "start"
            : "center",
      });
      if (!reduceMotion())
        target.animate(
          [
            { backgroundColor: "var(--tint)" },
            { backgroundColor: "transparent" },
          ],
          { duration: 1450, easing: "ease-out" },
        );
    });
    return () => cancelAnimationFrame(frame);
  }, [h.cid, h.chat?.id, h.anchor, h.page]);
  useEffect(() => {
    if (next && !working && ready && !sendGuard.current) {
      queue(false);
      void send();
    }
  }, [working, next, ready]);
  useEffect(() => {
    options((v) => ({ noPersonal: v.noPersonal }));
  }, [h.model, h.models.length, selected?.rev, selected?.connectionRev]);
  useEffect(() => {
    options((v) => ({ ...v, noPersonal: !!h.chat?.meta.noPersonal }));
  }, [h.chat?.id, h.chat?.meta.noPersonal]);
  function stop(key: string, interrupted = false) {
    run(async () => {
      await post("messages/" + key + "/stop?interrupted=" + interrupted);
      await invalidate("chats");
    });
  }
  async function submit(
    data: Obj,
    plan: Obj,
    byVoice: boolean,
    generation: number,
    keepDraft = false,
  ) {
    if (current.current.cid !== h.cid || generation !== voiceEpoch.current)
      return;
    const submitted = draftRevision.current;
    const result = await delivery
      .submit(
        { ...data, approval: plan.approval },
        submitted,
        keepDraft || !!data.regenerate,
      )
      .catch((error) => {
        if (
          byVoice &&
          error instanceof DeliveryError &&
          generation === voiceEpoch.current
        ) {
          window.dispatchEvent(new Event("bob:hangup"));
          if (!text) change(data.text);
        }
        throw error;
      });
    if (current.current.cid !== h.cid || generation !== voiceEpoch.current) {
      void invalidate("items", "chats");
      return;
    }
    if (byVoice) voiceTrust.current = trusted(plan);
    latestDraft.current = null;
    if (slot && !data.regenerate && (!keepDraft || byVoice))
      void updateDraft(slot, {});
    if (
      slot &&
      (keepDraft || data.regenerate || submitted !== draftRevision.current)
    )
      void updateDraft(
        "drafts/" +
          [
            h.chat?.project || h.project?.id || "home",
            result.chat,
            result.answers[0],
          ].join(":"),
        {
          text: input.current?.value || "",
          ...draftAttachments(byVoice && data.edit ? [] : attachments),
          edit,
          ...(!continueFiles && { continueFiles: false }),
        },
      );
    markTurn(result.question, result.answers);
    displayReceipt({
      actor: h.user.id,
      chat: result.chat,
      answer: result.answers[0],
      parent: data.parent,
      retry: data.regenerate,
      text: data.text,
    });
    if (empty && box.current)
      from.current = box.current.getBoundingClientRect().top;
    reset();
    near(true);
    if (data.regenerate && data.models.length === 1) h.choose(data.models);
    h.started(result.chat, result.answers[0]);
    if (byVoice && generation === voiceEpoch.current)
      window.dispatchEvent(
        new CustomEvent("bob:voice-sent", { detail: result.answers[0] }),
      );
  }
  async function send(opts: SendOpts = {}) {
    if (sendGuard.current || pending || loadingComposer || delivery.unresolved)
      return;
    const generation = voiceEpoch.current;
    const value = (opts.text ?? text).trim();
    if (!value) return;
    if (compare.length && !opts.regenerate && editing === undefined) {
      if (opts.voice && !text) change(value);
      setError(
        t(
          "Wähle im Vergleich zuerst die Antwort aus, mit der du fortfahren möchtest.",
          "Choose a reply in the comparison to continue.",
        ),
      );
      return;
    }
    const candidate =
      !opts.files &&
      !opts.skip &&
      !opts.continuation &&
      !opts.regenerate &&
      (opts.voice ? h.doc : opts.text === undefined)
        ? followUpFor(value, opts.voice)
        : undefined;
    const command =
      !opts.skip && !opts.regenerate && !opts.continuation && !edit;
    const task = command && isTaskRequest(value);
    const memory =
      command &&
      !task &&
      isMemoryRequest(value, !!(candidate || h.doc || attachments.length));
    const inline = task || memory ? undefined : candidate;
    if (
      inline &&
      (inline.proposal ||
        !window.dispatchEvent(
          new CustomEvent("bob:document-ready", {
            cancelable: true,
            detail: inline.id,
          }),
        ))
    ) {
      setError(
        t(
          "Schließe die Bearbeitung der Datei zuerst ab oder entferne sie aus der Nachricht.",
          "Finish editing the file first or remove it from this message.",
        ),
      );
      return;
    }
    const fs =
      opts.files ??
      (inline
        ? [inline]
        : opts.voice && h.doc && !attachments.length
          ? [h.doc]
          : attachments);
    if (
      !opts.skip &&
      /^(?:das gilt nur für dieses projekt|this only applies to this project)[.!]?$/i.test(
        value,
      )
    ) {
      if (h.project?.editable && !h.temp)
        h.open("project", {
          o: h.project,
          focusInstructions: true,
          onSaved: reset,
        });
      else
        setError(
          t(
            "Öffne ein bearbeitbares Projekt, um die Anweisung dort zu hinterlegen.",
            "Open a project you can edit to save instructions there.",
          ),
        );
      return;
    }
    if (task || memory) {
      if (
        h.temp ||
        h.project ||
        h.chat?.project ||
        (h.chat && h.chat.owner !== h.user.id)
      ) {
        setError(
          t(
            "Für persönliche Erinnerungen einen normalen privaten Chat öffnen.",
            "Use a private, regular chat for personal reminders.",
          ),
        );
        return;
      }
      if (!h.can(task ? "tasks" : "memory")) {
        const reason = task
          ? t(
              "Für dieses Konto sind Aufgaben nicht freigeschaltet.",
              "Tasks are not enabled for this account.",
            )
          : t(
              "Für dieses Konto ist das persönliche Gedächtnis nicht freigeschaltet.",
              "Personal memory is not enabled for this account.",
            );
        setError(reason);
        if (opts.voice) fail(reason);
        return;
      }
      let selection;
      if (task && selectionRequest(value) && !watchIntent(value).external) {
        const related = fs.length ? fs : h.doc ? [h.doc] : [];
        const id = taskSource(value, related, []);
        const file = related.find((f) => f.id === id);
        if (
          file &&
          window.dispatchEvent(
            new CustomEvent("bob:document-ready", {
              cancelable: true,
              detail: file.id,
            }),
          )
        ) {
          const cursor = officeSelection(file)?.anchor;
          const anchor =
            fs.length === 1 && file.anchor && !opts.voice
              ? file.anchor
              : (cursor ?? file.anchor ?? "");
          selection = requestedTaskLocation(value, file, anchor);
        }
        if (!selection) {
          const reason = t(
            "Wähle eine eindeutige Stelle in einer gespeicherten Datei. Prüfe, ob die Zelladresse zur Markierung passt, und schließe offene Entwürfe ab.",
            "Choose one location in a saved file. Check that the cell address matches the selection and finish any pending drafts.",
          );
          setError(reason);
          if (opts.voice) fail(reason);
          return;
        }
      }
      const current =
        task && !fs.length && !opts.files && !h.doc?.proposal
          ? reviewFile(value, h.doc, reuse)
          : undefined;
      const related = current ? [current] : fs;
      setError("");
      h.open(task ? "task" : "memory", {
        selection,
        text: value,
        command: memory,
        onSaved: opts.voice ? undefined : reset,
        source: h.cid,
        relatedFile: related[0]?.id,
        relatedFiles: task
          ? related
              .filter((file) => file.rev)
              .map(({ id, name, rev }) => ({ id, name, rev }))
          : undefined,
        local: h.local,
      });
      return;
    }
    if (!opts.model && !h.model) {
      h.open("models");
      return;
    }
    if (fs.some((f) => !f.rev)) {
      setError(
        t(
          "Unvollständige Anhänge erneut versuchen oder entfernen.",
          "Retry or remove incomplete attachments.",
        ),
      );
      return;
    }
    const currentMode =
      h.project?.meta.isolated && (opts.mode || mode) === "research"
        ? "auto"
        : opts.mode || mode;
    if (currentMode === "research" && !opts.research) {
      h.open("research", {
        text: value,
        run: (questions: string[], search: Obj) =>
          send({ ...opts, research: questions, search }),
      });
      return;
    }
    const settings = { ...params.settings };
    if (h.models.length !== 1 || (opts.model && opts.model !== h.model))
      delete settings.reasoning_effort;
    const targets = opts.model ? [opts.model] : h.models;
    const body = {
      request: id(),
      text: value,
      models: targets,
      chat: h.cid,
      project: h.project?.id,
      parent:
        opts.parent !== undefined
          ? opts.parent
          : editing !== undefined
            ? editing
            : leaf,
      regenerate: opts.regenerate,
      files: fs.map(({ id, rev, anchor }) => ({ id, rev, anchor })),
      temporary: h.temp,
      local: h.local,
      mode: currentMode,
      web: opts.continuation ? "off" : web,
      noPersonal: !!params.noPersonal,
      params: settings,
      output: params.output,
      vision:
        fs.some((f) => /\.(webp|png|jpe?g)$/i.test(f.name)) &&
        targets.every((mid) =>
          acceptsImages(h.catalog.models.find((m) => m.id === mid)),
        ),
      edit: opts.continuation ? false : edit || (!!inline && !inline.reading),
      continueFiles: !opts.skip && editing === undefined && continueFiles,
      exclude: opts.exclude,
      assistant: h.assistant?.id,
      assistantRevision: h.assistant?.rev,
      assistantRelease: h.assistant?.releaseId,
      collection: h.collection?.id,
      collectionRevision: h.collection?.rev,
      questions: opts.research || [],
      search: opts.search || {},
    };
    sending(true);
    sendGuard.current = true;
    setError("");
    try {
      const plan = await post("plan", body);
      if (current.current.cid !== h.cid || generation !== voiceEpoch.current)
        return;
      const target = plan.targets[0],
        prior = previousAnswer?.meta.origin;
      const known =
        selected &&
        target.id === selected.id &&
        target.rev === selected.rev &&
        target.target === selected.target &&
        target.connectionRev === selected.connectionRev &&
        target.external === selected.external;
      const samePath =
        !plan.turns ||
        (prior &&
          prior.connection === target.connection &&
          prior.connectionRev === target.connectionRev &&
          prior.id === target.id &&
          prior.rev === target.rev);
      const repeated = (x: Obj) =>
        previousAnswer?.meta.context?.some(
          (y: Obj) =>
            y.kind === x.kind &&
            y.id === x.id &&
            y.rev === x.rev &&
            y.anchor === x.anchor,
        );
      const added = plan.context.some(
        (x: Obj) =>
          !repeated(x) &&
          !["project", "assistant", "memory", "preferences"].includes(x.kind) &&
          !(
            x.kind === "file" &&
            fs.some((f) => f.id === x.id && f.rev === x.rev)
          ) &&
          !(x.kind === "collection" && h.collection?.id === x.id),
      );
      const direct =
        known &&
        samePath &&
        !(
          inline &&
          (inline.rev > 1 || !h.doc) &&
          target.external &&
          !previousAnswer?.meta.context?.some(
            (item: Obj) =>
              item.kind === "file" &&
              item.id === inline.id &&
              item.rev === inline.rev,
          )
        ) &&
        plan.targets.length === 1 &&
        (!plan.search ||
          (plan.search.quick &&
            h.catalog.services.search?.builtin &&
            !fs.length &&
            !opts.voice)) &&
        !added &&
        !target.warnings?.length;
      if (
        plan.consent &&
        !direct &&
        (!opts.voice || trusted(plan) !== voiceTrust.current)
      ) {
        approve({
          body,
          plan,
          voice: opts.voice,
          generation,
          keepDraft: opts.continuation || (opts.voice && !!text),
        });
        return;
      }
      await submit(
        body,
        plan,
        !!opts.voice,
        generation,
        opts.continuation || (opts.voice && !!text),
      );
    } catch (e) {
      setError(e instanceof ApiError ? e : (e as Error).message);
      if (opts.voice && !text) change(value);
    } finally {
      sending(false);
      sendGuard.current = false;
    }
  }
  function resume(m: Msg) {
    if (working || busy || pending || m.id !== leaf || !selected) return;
    void send({
      text: t(
        "Schreibe ab der letzten Stelle weiter, ohne den bisherigen Text zu wiederholen.",
        "Continue from where you left off without repeating the previous text.",
      ),
      parent: m.id,
      model: selected.id,
      files: [],
      mode: "auto",
      continuation: true,
      skip: true,
    });
  }
  function redo(m: Msg, mid?: string, exclude?: string[]) {
    if (
      !h.catalog.models.some(
        (x) => x.id === (mid || m.model) && (!h.local || !x.external),
      )
    ) {
      setError(
        t(
          "Dieses Modell ist nicht mehr verfügbar. Wähle im Menü der Antwort ein anderes Modell.",
          "This model is no longer available. Choose another from the answer menu.",
        ),
      );
      return;
    }
    const q = msgs.find((x) => x.id === m.parent);
    if (q)
      void send({
        text: q.text,
        parent: q.parent || null,
        regenerate: q.id,
        files: q.meta.files || [],
        model: mid || m.model,
        exclude,
        skip: true,
      });
  }
  function editQuestion(m: Msg) {
    change(m.text);
    files(m.meta.files || []);
    setEdit(!!m.meta.edit);
    editParent(m.parent || null);
    input.current?.focus();
  }
  function receive(filesIn: FileList | File[], replacement?: string) {
    if (loadingComposer) {
      setError(
        t(
          "Der Entwurf lädt noch. Bitte füge die Datei gleich erneut hinzu.",
          "The draft is loading. Try attaching the file again in a moment.",
        ),
      );
      return;
    }
    if (!h.can("upload")) {
      setError(t("Keine Upload-Berechtigung", "Upload not allowed"));
      return;
    }
    const all = Array.from(filesIn);
    if (!all.length) return;
    if (
      all.length + attachments.filter((a) => a.id !== replacement).length >
      25
    ) {
      setError(
        t(
          "Höchstens 25 Dateien pro Nachricht auswählen.",
          "Select up to 25 files per message.",
        ),
      );
      return;
    }
    const accept = (entries: { file: File; options?: Obj }[]) => {
      if (!entries.length) return;
      if (replacement) files((old) => old.filter((f) => f.id !== replacement));
      setError("");
      uploadEntries(entries);
    };
    if (all.some((f) => /\.(csv|tsv)$/i.test(f.name))) {
      h.open("csvImport", { files: all, accept });
    } else accept(all.map((file) => ({ file })));
  }
  function uploadEntries(entries: { file: File; options?: Obj }[]) {
    for (const { file, options } of entries) {
      const tmp = id();
      const f = { id: tmp, name: file.name, file, rev: 0, progress: 0 };
      files((old) => [...old, f]);
      draftRevision.current++;
      const data = new FormData();
      data.append("file", file);
      if (options) data.append("options", JSON.stringify(options));
      if (h.project) data.append("project", h.project.id);
      data.append("temporary", String(h.temp));
      data.append("local", String(h.local));
      const req = new XMLHttpRequest();
      uploadJobs.current.set(tmp, req);
      req.onloadend = () => {
        uploadJobs.current.delete(tmp);
      };
      const update = (v: Obj) =>
        files((old) => old.map((x) => (x.id === tmp ? { ...x, ...v } : x)));
      void sendFile(req, data, h.user.id, update)
        .then((result) => {
          if (current.current.user.id !== h.user.id) return;
          update({
            id: result.id,
            name: result.name,
            rev: result.rev,
            file: undefined,
            progress: undefined,
            phase: undefined,
            ext: result.meta.ext,
            uploaded:
              !!result.actions?.includes("edit") && !result.meta.readonly,
            readiness: readyState(result),
          });
          void invalidate("items");
        })
        .catch((e) => {
          if (e.name !== "AbortError") update({ error: e.message });
        });
    }
  }
  function remove(fid: string) {
    draftRevision.current++;
    uploadJobs.current.get(fid)?.abort();
    files((old) => old.filter((x) => x.id !== fid));
    setEdit(false);
    inherit(false);
    setError("");
  }
  const startVoice = (type: string) => {
    listen(type);
    window.dispatchEvent(new CustomEvent("bob:voice-mode", { detail: type }));
  };
  const noModel = !selected;
  return (
    <section
      className={"chat " + (empty ? "new " : "") + (drag ? "drag" : "")}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          dragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) dragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragging(false);
        if (e.dataTransfer.files.length) receive(e.dataTransfer.files);
      }}
    >
      <Header />
      {drag && (
        <div className="dropArea">
          <Upload />
          {t("Dateien hier ablegen", "Drop files here")}
        </div>
      )}
      {h.temp && (
        <div className="notice">
          {t(
            "Temporär · höchstens 1 Stunde auf diesem Server. Externe Dienste haben eigene Fristen.",
            "Temporary · up to 1 hour on this server. External retention varies.",
          )}
        </div>
      )}
      {h.local && (
        <div className="notice">
          {t("Nur lokale Verarbeitung", "Local processing only")}
        </div>
      )}
      {!empty && (
        <section
          className="messages"
          ref={scroller}
          onScroll={scroll}
          onWheel={(e) => {
            if (e.deltaY < 0 && e.currentTarget.scrollTop > 0) near(false);
          }}
        >
          {!h.chat && !arriving ? (
            <Busy />
          ) : (
            <div
              className={"reading " + (compare.length > 1 ? "comparing" : "")}
            >
              {displayed.map((m) =>
                compare.length > 1 && m.id === leaf ? (
                  <div key={m.id}>
                    <ComparisonHeader answers={compare} />
                    <div className="comparison">
                      {compare.map((x) => (
                        <Answer
                          comparison={chooseAnswer}
                          key={x.id}
                          m={x}
                          redo={redo}
                          edit={editQuestion}
                          stop={stop}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <Answer
                    key={m.id}
                    m={m}
                    resume={
                      m.id === leaf && selected && !directBlocked && ready
                        ? () => resume(m)
                        : undefined
                    }
                    researchAgain={
                      m.id === leaf && selected && !directBlocked && ready
                        ? (text, research, search) =>
                            void send({
                              text,
                              research,
                              search,
                              parent: m.id,
                              mode: "research",
                              files: [],
                              continuation: true,
                              skip: true,
                            })
                        : undefined
                    }
                    redo={redo}
                    edit={editQuestion}
                    stop={stop}
                  />
                ),
              )}
              {arriving && (
                <>
                  {!arriving.retry && (
                    <div
                      className="msg question acceptedTurn"
                      aria-hidden="true"
                    >
                      <div className="bubble">{arriving.text}</div>
                      <div className="msgActions" />
                    </div>
                  )}
                  <div className="msg acceptedReply">
                    <div className="answerProgress">
                      <div className="answerProgressRow">
                        <AnswerActivity phase="thinking" />
                      </div>
                    </div>
                  </div>
                </>
              )}
              {comparison.group.length > 1 && !compare.length && (
                <button
                  type="button"
                  className="quiet comparisonBack"
                  onClick={comparison.reopen}
                >
                  {t("Vergleich erneut öffnen", "Reopen comparison")}
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {activeMsgs.map((m) => (
        <Streaming key={m.id} m={m} />
      ))}
      <div className="composeWrap">
        {!bottom && !empty && (
          <Icon
            className="latest"
            label={t("Zur neuesten Antwort", "Latest reply")}
            onClick={latest}
          >
            <ArrowDown />
          </Icon>
        )}
        {empty && (
          <div className="greeting">
            {h.assistant ? (
              <h1>{h.assistant.name}</h1>
            ) : h.project ? (
              <h1>{h.project.name}</h1>
            ) : h.user.prefs.greet !== false ? (
              <h1>
                {firstName
                  ? t(
                      "Schön, dass du da bist, " + firstName + ".",
                      "Good to see you, " + firstName + ".",
                    )
                  : t("Wie kann ich dir helfen?", "How can I help?")}
              </h1>
            ) : null}
          </div>
        )}
        {busy && !working && !pending && !arriving && (
          <span role="status" className="submissionMeter">
            <span className="srText">
              {t("Prüfe Anfrage", "Checking request")}
            </span>
          </span>
        )}
        {error && (
          <BudgetIssue
            error={error}
            focus={() => {
              setError("");
              input.current?.focus();
            }}
            models={
              h.catalog.models.filter((m) => !h.local || !m.external).length > 1
                ? () => h.open("models")
                : undefined
            }
            parameters={
              selected
                ? () =>
                    h.open("params", { params, options, model: selected, mode })
                : undefined
            }
          />
        )}
        {!error &&
          !pending &&
          !text &&
          previousAnswer?.owner === h.user.id &&
          (previousAnswer.state === "done" || active(previousAnswer)) &&
          previousAnswer.meta.origin?.warnings?.length > 0 && (
            <BudgetWarnings
              targets={[previousAnswer.meta.origin]}
              finished={!active(previousAnswer)}
            />
          )}
        {drafts.notice && (
          <div className="row wrap draftNotice" role="status">
            <small>
              {drafts.notice.conflict
                ? t(
                    "Der Entwurf wurde in einem anderen Fenster geändert.",
                    "This draft changed in another window.",
                  )
                : t(
                    "Entwurf noch nicht gesichert. Lass dieses Fenster geöffnet.",
                    "Draft not saved yet. Keep this window open.",
                  )}
            </small>
            {drafts.notice.conflict ? (
              <Action onRun={resolveDraft} disabled={busy || !ready}>
                {t("Entwürfe vergleichen", "Compare drafts")}
              </Action>
            ) : (
              <button type="button" className="quiet" onClick={drafts.retry}>
                {t("Erneut sichern", "Retry saving")}
              </button>
            )}
          </div>
        )}
        {compared && compared.slot === slot && (
          <Modal
            title={t("Entwürfe vergleichen", "Compare drafts")}
            close={() => compareDrafts(undefined)}
          >
            <div className="stack">
              <small>
                {t(
                  "Wähle die Fassung, die du behalten möchtest. Es wird keine Nachricht gesendet.",
                  "Choose which draft to keep. No message will be sent.",
                )}
              </small>
              {[true, false].map((mine) => {
                const body = mine ? text : compared.data.text;
                const refs = mine
                  ? attachments
                  : restoreAttachments(compared.data);
                return (
                  <section key={String(mine)} className="stack tight">
                    <strong>
                      {mine
                        ? t("In diesem Fenster", "In this window")
                        : t("Auf dem Server", "On the server")}
                    </strong>
                    <div className="draftCompare scroll">
                      {body || t("Kein Text", "No text")}
                    </div>
                    {refs.map((f) => (
                      <small key={f.id}>
                        {f.name}
                        {f.rev ? " · v" + f.rev : ""}
                      </small>
                    ))}
                    <button
                      type="button"
                      disabled={busy || !ready || !!uploadJobs.current.size}
                      onClick={() => chooseDraft(compared.data, mine)}
                    >
                      {mine
                        ? t("Meine Fassung sichern", "Save my version")
                        : t(
                            "Gesicherte Fassung übernehmen",
                            "Use saved version",
                          )}
                    </button>
                  </section>
                );
              })}
            </div>
          </Modal>
        )}
        {delivery.unresolved && (
          <div className="row wrap" role="status">
            <small>
              {t(
                "Zustellung offen. Die Prüfung startet keinen weiteren Auftrag.",
                "Delivery unknown. Checking it will not start another request.",
              )}
            </small>
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={checkDelivery}
            >
              {t("Zustellung prüfen", "Check delivery")}
            </button>
          </div>
        )}
        {pending && (
          <Transfer
            pending={pending}
            cancel={() => {
              approve(undefined);
              input.current?.focus();
            }}
            submit={async () => {
              try {
                await submit(
                  pending.body,
                  pending.plan,
                  pending.voice,
                  pending.generation,
                  pending.keepDraft,
                );
              } catch (e) {
                approve(undefined);
                if (e instanceof ApiError) {
                  setError(e);
                  return;
                }
                throw e;
              }
            }}
          />
        )}
        {h.chat && !h.chat.editable ? (
          <Action
            className="primary"
            onRun={async () => {
              const r = await post("chats/" + h.cid + "/copy", { leaf });
              h.select(r.id);
            }}
          >
            {t("Privat weiterchatten", "Continue privately")}
          </Action>
        ) : (
          <>
            {h.can("voice") && (
              <Suspense>
                <Voice
                  mode={voice}
                  setMode={listen}
                  text={text}
                  change={change}
                  busy={working || busy}
                  attachments={attachments}
                  answer={path.at(-1)}
                  pending={!!pending || !!h.dialog || !!delivery.unresolved}
                  editTarget={voiceEditTarget}
                  speak={(s) => send({ text: s, voice: true })}
                  stop={() => activeMsgs.forEach((m) => stop(m.id, true))}
                />
              </Suspense>
            )}
            {direct && realtime && (
              <Suspense>
                <Realtime
                  attachments={attachments}
                  parent={leaf}
                  close={() => conversation(false)}
                />
              </Suspense>
            )}
            <div
              ref={box}
              className="composer"
              inert={!!pending}
              hidden={!!pending}
            >
              <span className="composeSurface" aria-hidden="true" />
              <PlusMenu
                upload={() => upload.current?.click()}
                camera={() => camera.current?.click()}
                receive={receive}
                focus={() => input.current?.focus()}
                web={web}
                setWeb={setWeb}
                mode={mode}
                setMode={setMode}
                params={params}
                options={options}
                model={selected}
                realtime={traditional && realtime ? startDirect : undefined}
              />

              {(attachments.length > 0 ||
                followUp ||
                reuse.length > 0 ||
                edit ||
                editing !== undefined ||
                h.collection ||
                h.assistant ||
                mode !== "auto" ||
                web === "always") && (
                <div className="chiprow">
                  {followUp && (
                    <ComposerTag
                      name={
                        (followUp.reading
                          ? t("Lesen · ", "Read · ")
                          : t("Bearbeiten · ", "Edit · ")) +
                        followUp.name +
                        (followUp.anchor ? " · " + followUp.anchor : "") +
                        " · v" +
                        followUp.rev
                      }
                      clear={() => inherit(false)}
                    />
                  )}
                  {mode !== "auto" && (
                    <ComposerTag
                      name={modes[mode]}
                      clear={() => setMode("auto")}
                    />
                  )}
                  {reuse.length > 0 && (
                    <ComposerTag
                      name={
                        t("Aktueller Stand · ", "Latest version · ") +
                        reuse
                          .map(
                            (f) => f.name + (f.anchor ? " · " + f.anchor : ""),
                          )
                          .join(", ")
                      }
                      clear={() => inherit(false)}
                    />
                  )}
                  {editing !== undefined && (
                    <ComposerTag
                      name={t("Alternative Frage", "Alternative question")}
                      clear={() => editParent(undefined)}
                    />
                  )}
                  {edit && (
                    <ComposerTag
                      name={t("Mit KI bearbeiten", "Edit with AI")}
                      clear={() => setEdit(false)}
                    />
                  )}
                  {h.assistant && (
                    <ComposerTag
                      name={"@" + h.assistant.name + " · v" + h.assistant.rev}
                      clear={() => h.setAssistant(undefined)}
                    />
                  )}
                  {h.collection && (
                    <ComposerTag
                      name={h.collection.name + " · v" + h.collection.rev}
                      clear={() => h.setCollection(undefined)}
                    />
                  )}
                  {web === "always" && (
                    <ComposerTag
                      name={t("Websuche", "Web search")}
                      clear={() => setWeb("off")}
                    />
                  )}
                  {attachments.map((f) =>
                    f.rev ? (
                      <FileTag
                        key={f.id}
                        file={f}
                        readiness={f.readiness}
                        remove={() => remove(f.id)}
                      />
                    ) : (
                      <div key={f.id} className="row wrap">
                        {f.error ? (
                          <span role="alert">
                            {f.name} · {f.error}
                          </span>
                        ) : (
                          <FileProgress name={f.name} stage={f} />
                        )}
                        {f.error && f.file && (
                          <ProtectedPreview file={f.file} error={f.error} />
                        )}
                        {f.error && f.file && (
                          <button
                            onClick={() => {
                              receive([f.file!], f.id);
                            }}
                          >
                            {t("Erneut versuchen", "Retry")}
                          </button>
                        )}
                        {f.error && !f.file && h.can("upload") && (
                          <>
                            <button
                              onClick={(e) =>
                                (
                                  e.currentTarget
                                    .nextElementSibling as HTMLInputElement
                                ).click()
                              }
                            >
                              {t("Datei erneut auswählen", "Choose file again")}
                            </button>
                            <input
                              hidden
                              type="file"
                              onChange={(e) => {
                                if (e.target.files)
                                  receive(e.target.files, f.id);
                                e.target.value = "";
                              }}
                            />
                          </>
                        )}
                        <button onClick={() => remove(f.id)}>
                          {t("Ohne diese Datei", "Without this file")}
                        </button>
                      </div>
                    ),
                  )}
                </div>
              )}
              {refs.menu}
              <textarea
                ref={input}
                rows={1}
                readOnly={loadingComposer}
                aria-busy={loadingComposer}
                value={text}
                {...refs.attributes}
                onChange={refs.edit}
                aria-label={t("Nachricht", "Message")}
                placeholder={
                  loadingComposer
                    ? t("Entwurf wird geladen …", "Loading draft…")
                    : working
                      ? t("Nächste Nachricht …", "Next message…")
                      : t("Chatbob fragen", "Ask Chatbob")
                }
                onKeyDown={(e) => {
                  if (loadingComposer || refs.keyboard(e)) return;
                  if (
                    e.key === "Enter" &&
                    !e.nativeEvent.isComposing &&
                    !e.shiftKey &&
                    (!h.user.prefs.ctrlEnter || e.ctrlKey || e.metaKey)
                  ) {
                    e.preventDefault();
                    if (working) queue(true);
                    else void send();
                  }
                }}
                onPaste={(e) => {
                  if (e.clipboardData.files.length) {
                    e.preventDefault();
                    receive(e.clipboardData.files);
                  }
                }}
              />
              <input
                type="file"
                hidden
                ref={upload}
                multiple
                onChange={(e) => {
                  if (e.target.files) receive(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                type="file"
                hidden
                ref={camera}
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  if (e.target.files) receive(e.target.files);
                  e.target.value = "";
                }}
              />
              <div className="composeTools">
                <ModelMenu
                  model={selected}
                  mode={mode}
                  params={params}
                  options={options}
                />
                {traditional && (
                  <Icon
                    label={t("Diktieren", "Dictate")}
                    disabled={loadingComposer}
                    title={t("Diktieren", "Dictate") + " · " + voiceRoute}
                    onClick={() => startVoice("dictate")}
                  >
                    <Mic />
                  </Icon>
                )}
                {working ? (
                  <Icon
                    className="send stop"
                    label={t("Stoppen", "Stop")}
                    onClick={() => activeMsgs.forEach((m) => stop(m.id))}
                  >
                    <Square fill="currentColor" />
                  </Icon>
                ) : text.trim() || (!traditional && !realtime) ? (
                  <Icon
                    label={t("Senden", "Send")}
                    title={
                      selected?.external
                        ? t("Senden an ", "Send to ") +
                          selected.provider +
                          " · " +
                          selected.target
                        : t("Senden", "Send")
                    }
                    className="send"
                    disabled={
                      busy ||
                      !!delivery.unresolved ||
                      !text.trim() ||
                      loadingComposer
                    }
                    onClick={() => void send()}
                  >
                    <ArrowUp />
                  </Icon>
                ) : traditional ? (
                  <Icon
                    label={t("Sprachchat", "Voice chat")}
                    disabled={
                      (loadingComposer || !!delivery.unresolved) &&
                      voice !== "talk"
                    }
                    title={t("Sprachchat", "Voice chat") + " · " + voiceRoute}
                    className={"talk " + (voice === "talk" ? "active" : "")}
                    onClick={() => startVoice("talk")}
                  >
                    <AudioLines />
                  </Icon>
                ) : (
                  <Icon
                    label={t("Echtzeitgespräch", "Realtime conversation")}
                    className="talk"
                    onClick={startDirect}
                    disabled={directBlocked || !!delivery.unresolved}
                  >
                    <Radio />
                  </Icon>
                )}
              </div>
            </div>
            {selected?.external && !!text.trim() && !pending && (
              <small className="targetLine" title={selected.target}>
                {t("An ", "To ")}
                {selected.provider} · {t("Extern", "External")}
                {path.length > 0 && t(" mit Verlauf", " with history")}
                {!h.project &&
                  !h.temp &&
                  !params.noPersonal &&
                  (h.user.prefs.instructions ||
                    (h.user.prefs.memoryMode &&
                      h.user.prefs.memoryMode !== "off" &&
                      h.user.prefs.useMemory !== false)) &&
                  t(" · personalisiert", " · personalized")}
              </small>
            )}
            {params.noPersonal && !h.temp && !h.project && (
              <small>{t("Ohne Personalisierung", "No personalization")}</small>
            )}
            {working && text && (
              <button className="link" onClick={() => queue(!next)}>
                {next
                  ? t("Vormerkung aufheben", "Cancel queued message")
                  : t("Als Nächstes senden", "Send next")}
              </button>
            )}
            {noModel && !working && (
              <div className="noModel">
                {h.user.role === "admin" ? (
                  <button className="link" onClick={() => h.go("admin")}>
                    {t("Ersten Anbieter verbinden", "Connect a provider")}
                    <ChevronRight />
                  </button>
                ) : (
                  t(
                    "Kein Modell freigegeben. Bitte wende dich an die Verwaltung.",
                    "No model has been shared with you yet.",
                  )
                )}
              </div>
            )}
            {empty &&
              !h.project &&
              !h.assistant &&
              !text &&
              !attachments.length &&
              !pending && (
                <div className="starters">
                  {h.can("upload") && (
                    <button onClick={() => upload.current?.click()}>
                      <FileChartColumn />
                      {t("Datei auswerten", "Analyze a file")}
                    </button>
                  )}
                  {h.can("office") && (
                    <button onClick={() => h.open("newFile")}>
                      <FilePlus2 />
                      {t("Dokument erstellen", "New document")}
                    </button>
                  )}
                  {h.can("research") &&
                  h.catalog.services.search &&
                  !h.local ? (
                    <button
                      onClick={() => {
                        setMode("research");
                        input.current?.focus();
                      }}
                    >
                      <Search />
                      {t("Recherchieren", "Research")}
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setMode("learn");
                        input.current?.focus();
                      }}
                    >
                      <BookOpen />
                      {t("Etwas Neues lernen", "Learn something new")}
                    </button>
                  )}
                </div>
              )}
          </>
        )}
      </div>
    </section>
  );
}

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
import { Busy, Issue, Drop, Icon, Modal, Action, Field } from "./ui";
import {
  type Msg,
  type Obj,
  type Ref,
  type Chat,
  type Item,
  type Model,
  acceptsImages,
  call,
  post,
  patch,
  put,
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
import { outputFiles } from "./GeneratedFile";
import { editTarget } from "./fileFollowUp";
import { officeSelection, spokenTarget } from "./officeSelection";
import { isMemoryRequest } from "./memoryIntent";
import { isTaskRequest } from "./taskSchedule";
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
          if (!active(cached) || cached.seq > newer.seq) return old;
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
    );
  }, [m.id]);
  return null;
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

type Attachment = Ref & { file?: File; progress?: number; error?: string };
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
    h.can("web") && h.catalog.services.search && !h.local
      ? (webChoice ?? (h.catalog.services.search.builtin ? "auto" : "off"))
      : "off";
  const [busy, sending] = useState(false),
    [error, setError] = useState(""),
    [pending, approve] = useState<Obj>();
  const [drag, dragging] = useState(false),
    [editing, editParent] = useState<string | null>(),
    [next, queue] = useState(false);
  const [voice, listen] = useState(""),
    [ready, loaded] = useState(false);
  const [long, expand] = useState(false);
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
  const directBlocked =
    working ||
    busy ||
    !!pending ||
    !!h.dialog ||
    (!!h.cid && !h.chat) ||
    attachments.some((a) => !a.rev || !!a.error);
  const startDirect = () => {
    if (!directBlocked) {
      window.dispatchEvent(new Event("bob:hangup"));
      conversation(true);
    }
  };
  const compare =
    path.at(-1)?.role === "assistant" && h.models.length > 1
      ? msgs.filter(
          (m) => m.role === "assistant" && m.parent === path.at(-1)?.parent,
        )
      : [];
  const slot =
    h.temp || (h.chat && !h.chat.editable) || (h.cid && !h.chat)
      ? ""
      : "drafts/" +
        [
          h.chat?.project || h.project?.id || "home",
          h.cid || "new",
          leaf || "base",
        ].join(":");
  const [continueFiles, inherit] = useState(true);
  function followUpFor(value: string, spoken = false) {
    // A freshly created workbook is both open and attached. It is still
    // a single target. An explicit attachment selection takes precedence.
    const sameAttachment =
      spoken &&
      attachments.length === 1 &&
      attachments[0].id === h.doc?.id &&
      attachments[0].rev === h.doc.rev &&
      !attachments[0].anchor &&
      !attachments[0].source;
    if (
      h.project ||
      h.chat?.project ||
      (attachments.length && !sameAttachment) ||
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
    if (spoken && h.doc) {
      const selected = officeSelection(h.doc);
      if (selected) return spokenTarget(value, h.doc, selected);
    }
    return editTarget(value, path, h.user.id, h.doc, outputFiles);
  }
  const inferred = followUpFor(text);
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
    latestDraft = useRef<null | { slot: string; payload: Obj }>(null);
  const writes = useRef(Promise.resolve());
  const uploadJobs = useRef(new Map<string, XMLHttpRequest>());
  function updateDraft(slot: string, payload: Obj) {
    writes.current = writes.current
      .then(() => put(slot, { ...payload, _owner: h.user.id }))
      .catch(fail);
    return writes.current;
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
    reset();
    for (const req of uploadJobs.current.values()) req.abort();
    uploadJobs.current.clear();
    loadedSlot.current = "";
    if (!slot) {
      loaded(true);
      return;
    }
    loaded(false);
    const stamp = draftRevision.current;
    void writes.current
      .then(() => call(slot))
      .then((d) => {
        if (!valid || stamp !== draftRevision.current) return;
        type(d.text || "");
        files(d.files || []);
        setEdit(!!d.edit);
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
      text || attachments.length
        ? { text, edit, files: attachments.filter((x) => x.rev > 0) }
        : {};
    const pendingDraft = { slot, payload };
    latestDraft.current = pendingDraft;
    const tid = setTimeout(() => {
      // Discard only the submitted draft. The next "New chat" immediately
      // reuses the same server slot and must be writable without a cooldown.
      if (latestDraft.current === pendingDraft) {
        void updateDraft(slot, payload);
        latestDraft.current = null;
      }
    }, 400);
    return () => clearTimeout(tid);
  }, [text, attachments, slot, edit, ready, busy]);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const resize = () => {
      if (!el.clientWidth) return;
      el.style.height = "auto";
      const height = el.value ? el.scrollHeight : 24;
      el.style.height = Math.min(210, height) + "px";
      const multi = el.value.includes("\n") || el.value.length >= 12;
      if (!multi && long) expand(false);
      else if (multi && height > 38 && !long) expand(true);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, long, h.page, pending]);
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
    near(true);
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
    const result = await post("send", { ...data, approval: plan.approval });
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
          files:
            byVoice && data.edit ? [] : attachments.filter((x) => x.rev > 0),
          edit,
        },
      );
    markTurn(result.question, result.answers);
    if (empty && box.current)
      from.current = box.current.getBoundingClientRect().top;
    reset();
    near(true);
    h.started(result.chat, result.answers[0]);
    if (byVoice && generation === voiceEpoch.current)
      window.dispatchEvent(
        new CustomEvent("bob:voice-sent", { detail: result.answers[0] }),
      );
  }
  async function send(opts: SendOpts = {}) {
    if (sendGuard.current || pending) return;
    const generation = voiceEpoch.current;
    const value = (opts.text ?? text).trim();
    if (!value) return;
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
        ? [{ ...inline, anchor: opts.voice ? inline.anchor : undefined }]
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
      h.open(task ? "task" : "memory", {
        text: value,
        command: memory,
        onSaved: opts.voice ? undefined : reset,
        source: h.cid,
        relatedFile: fs[0]?.id,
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
    const currentMode = opts.mode || mode;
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
      edit: opts.continuation ? false : edit || !!inline,
      continueFiles: !opts.skip && editing === undefined && continueFiles,
      exclude: opts.exclude,
      assistant: h.assistant?.id,
      assistantRelease: h.assistant?.releaseId,
      collection: h.collection?.id,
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
      setError((e as Error).message);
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
  function receive(filesIn: FileList | File[]) {
    if (!h.can("upload")) {
      setError(t("Keine Upload-Berechtigung", "Upload not allowed"));
      return;
    }
    const all = Array.from(filesIn);
    if (all.some((f) => /\.(csv|tsv)$/i.test(f.name))) {
      h.open("csvImport", { files: all, accept: uploadEntries });
    } else uploadEntries(all.map((file) => ({ file })));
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
      req.open("POST", url("files"));
      req.setRequestHeader("X-Chatbob", "1");
      const update = (v: Obj) =>
        files((old) => old.map((x) => (x.id === tmp ? { ...x, ...v } : x)));
      req.upload.onprogress = (e) => {
        if (e.lengthComputable)
          update({ progress: Math.floor((e.loaded / e.total) * 100) });
      };
      req.onload = () => {
        let result: Obj;
        try {
          result = JSON.parse(req.responseText);
        } catch {
          result = {};
        }
        if (req.status === 200 && result.id) {
          update({
            id: result.id,
            rev: result.rev,
            file: undefined,
            progress: undefined,
            ext: result.meta.ext,
          });
          void invalidate("items");
          if (h.user.prefs.autoOpen !== false && current.current.cid === h.cid)
            h.show({ name: result.name, id: result.id, rev: result.rev });
        } else
          update({
            error: result.detail || t("Upload fehlgeschlagen", "Upload failed"),
          });
      };
      req.onerror = () =>
        update({ error: t("Verbindung verloren", "Connection lost") });
      req.send(data);
    }
  }
  function remove(fid: string) {
    uploadJobs.current.get(fid)?.abort();
    files((old) => old.filter((x) => x.id !== fid));
    setEdit(false);
    inherit(false);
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
          {!h.chat ? (
            <Busy />
          ) : (
            <div
              className={"reading " + (compare.length > 1 ? "comparing" : "")}
            >
              {path.map((m) =>
                compare.length > 1 && m.id === leaf ? (
                  <div className="comparison" key={m.id}>
                    {compare.map((x) => (
                      <Answer
                        comparison
                        key={x.id}
                        m={x}
                        redo={redo}
                        edit={editQuestion}
                        stop={stop}
                      />
                    ))}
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
                    redo={redo}
                    edit={editQuestion}
                    stop={stop}
                  />
                ),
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
        {busy && !working && !pending && <AnswerActivity phase="thinking" />}
        {error && <Issue error={error} />}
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
                  pending={!!pending || !!h.dialog}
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
              className={"composer" + (long ? " expanded" : "")}
              inert={!!pending}
              hidden={!!pending}
            >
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
                      name={t("Bearbeiten · ", "Edit · ") + followUp.name}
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
                        reuse.map((f) => f.name).join(", ")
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
                      name={"@" + h.assistant.name}
                      clear={() => h.setAssistant(undefined)}
                    />
                  )}
                  {h.collection && (
                    <ComposerTag
                      name={h.collection.name}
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
                        remove={() => remove(f.id)}
                      />
                    ) : (
                      <div key={f.id} className="row wrap">
                        <span>
                          {f.name} ·{" "}
                          {f.error ||
                            (f.progress === 100
                              ? t("Dateiprüfung …", "Checking file…")
                              : f.progress + " %")}
                        </span>
                        {f.error && f.file && (
                          <button
                            onClick={() => {
                              remove(f.id);
                              receive([f.file!]);
                            }}
                          >
                            {t("Erneut versuchen", "Retry")}
                          </button>
                        )}
                        <button onClick={() => remove(f.id)}>
                          {t("Ohne diese Datei", "Without this file")}
                        </button>
                      </div>
                    ),
                  )}
                </div>
              )}
              <textarea
                ref={input}
                rows={1}
                value={text}
                onChange={(e) => {
                  change(e.target.value);
                  if (["/", "@"].includes(e.target.value))
                    h.open("references", { type: e.target.value });
                }}
                aria-label={t("Nachricht", "Message")}
                placeholder={
                  working
                    ? t("Nächste Nachricht …", "Next message…")
                    : t("Chatbob fragen", "Ask Chatbob")
                }
                onKeyDown={(e) => {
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
                    title={t("Diktieren", "Dictate") + " · " + voiceRoute}
                    onClick={() => startVoice("dictate")}
                  >
                    <Mic />
                  </Icon>
                )}
                {working ? (
                  <Icon
                    className="send"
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
                    disabled={busy || !text.trim() || (!!h.cid && !h.chat)}
                    onClick={() => void send()}
                  >
                    <ArrowUp />
                  </Icon>
                ) : traditional ? (
                  <Icon
                    label={t("Sprachchat", "Voice chat")}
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
                    disabled={directBlocked}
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

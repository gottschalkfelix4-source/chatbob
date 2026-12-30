import { useEffect, useRef, useState, Component, type ReactNode } from "react";
import { DocumentTabs } from "./PanelControls";
import {
  X,
  ChevronDown,
  Printer,
  SlidersHorizontal,
  Share,
  Eye,
  FileDiff,
  Maximize2,
  Minimize2,
  ChevronLeft,
  ChevronRight,
  Save,
  Check,
  Plus,
  Minus,
  MessageCircleQuestion,
  PanelRightOpen,
  Pencil,
  History,
  Undo2,
  Redo2,
  Download,
  FileText,
  RefreshCw,
  Search,
  Trash2,
  FileX2,
  ArrowRight,
  FileCog,
  Palette,
  CalendarClock,
} from "lucide-react";
import { useHub } from "./state";
import { actionsFor } from "./selectionActions";
import OfficeDesign, { supportsDesign } from "./OfficeDesign";
import ChangeReview, { DesignSummary } from "./ChangeReview";
import MergeDraft, { type MergePlan } from "./MergeDraft";
import { pasteBatch, splitUndo } from "./sheetClipboard";
import VersionCompare from "./VersionCompare";
import {
  type Obj,
  type Ref,
  type List,
  type Item,
  fail,
  t,
  url,
  run,
  good,
  save,
  useData,
  post,
  put,
  del,
  call,
  invalidate,
  date,
  size,
} from "./api";
import {
  Action,
  Drop,
  Icon,
  Issue,
  Find,
  Tabs,
  KindIcon,
  Modal,
  CheckBox,
} from "./ui";
import { Grid } from "./Grid";
import { taskLocation, textRange } from "./officeSelection";
import { ruleText } from "./sheetRules";
import { pendingSave } from "./officeImportSlot";
import { useDocumentView } from "./useDocumentView";
import Timeline from "./Timeline";
import { Word, Slides, PDF, TextEditor } from "./Editors";
import OfficeStatus from "./OfficeStatus";
import OfficeImport from "./OfficeImport";
import "./documents.css";
import CanvasWorkspace from "./CanvasWorkspace";
class Isolate extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <Issue
        error={t("Vorschau nicht verfügbar", "Preview unavailable")}
        retry={() => this.setState({ error: false })}
      />
    ) : (
      this.props.children
    );
  }
}
function str(x: any) {
  return x == null
    ? "–"
    : typeof x === "object"
      ? JSON.stringify(x)
      : String(x);
}
function Difference({ changes }: { changes: Obj[] }) {
  return (
    <div className="differences">
      {changes.map((c, i) => (
        <div className="diff" key={i}>
          <div className="spread">
            <b>
              {c.target === "@design"
                ? t("Formatierung", "Formatting")
                : c.target}
            </b>
            <span className={"tag " + (c.direct ? "warn" : "")}>
              {c.direct ? t("Direkt", "Direct") : t("Berechnet", "Calculated")}
            </span>
          </div>
          {c.target === "@design" ? (
            <DesignSummary theme={c.value} scope={c.scope} />
          ) : c.condition ? (
            <div className="difference">
              <del>
                {c.condition.was
                  ? ruleText(c.condition.was)
                  : t("Keine Regel", "No rule")}
              </del>
              <ArrowRight />
              <ins>
                {c.condition.next
                  ? ruleText(c.condition.next)
                  : t("Regel entfernt", "Rule removed")}
              </ins>
            </div>
          ) : c.before === c.value &&
            typeof c.value === "string" &&
            c.value.startsWith("=") ? (
            <code>{c.value}</code>
          ) : (
            <div className="difference">
              <del>{str(c.before)}</del>
              <ArrowRight />
              <ins>{str(c.value)}</ins>
            </div>
          )}
          {(c.old !== c.before || c.new !== c.value) &&
            (c.old != null || c.new != null) && (
              <div className="difference">
                <del>{str(c.old)}</del>
                <ArrowRight />
                <ins>{str(c.new)}</ins>
              </div>
            )}
        </div>
      ))}
    </div>
  );
}
function initial(v: Obj) {
  if (v.type === "board") return "BOARD";
  if (v.type === "mesh") return "3D";
  return ["audio", "video"].includes(v.type)
    ? ""
    : v.sheets
      ? v.sheets[0].name + "!A1"
      : v.slides
        ? v.slides[0].shapes[0]?.id || v.slides[0].id + ".notes"
        : v.blocks?.[0]?.id || (v.pages ? "PDF1" : "L1");
}
function Editor({
  file,
  full,
  toggle,
}: {
  file: Ref;
  full: boolean;
  toggle: () => void;
}) {
  const h = useHub(),
    base = "files/" + file.id,
    q = useDocumentView(file, h.user.id, h.doc?.id === file.id && h.docView);
  const data = q.data,
    obj = data?.file as Item | undefined,
    orig = data?.view,
    ext = obj?.meta.ext;
  const openedFile = obj && !obj.expires && !h.temp ? obj.id : undefined;
  useEffect(() => {
    if (!openedFile) return;
    // Measure real opens only. A preview image or a temporary conversation
    // must not add the document to the account's recently opened list.
    const timer = window.setTimeout(() => {
      void post("items/library/opened", { id: openedFile, actor: h.user.id })
        .then(() => invalidate("items/library/"))
        .catch(() => undefined);
    }, 350);
    return () => clearTimeout(timer);
  }, [openedFile, h.user.id]);
  const [ops, edit] = useState<Obj[]>([]),
    [future, redo] = useState<Obj[][]>([]),
    [preview, setPreview] = useState<Obj>(),
    [printPage, setPrintPage] = useState("PDF1"),
    [exporting, setExporting] = useState(false),
    [tab, setTab] = useState("edit"),
    [correcting, setCorrecting] = useState<string>(),
    [anchor, select] = useState(file.anchor || ""),
    [pickedCell, markCell] = useState("");
  function show(next: string) {
    if (correcting) {
      editor.current
        ?.querySelector<HTMLElement>(".reviewCorrection :is(input,textarea)")
        ?.focus();
      return;
    }
    setTab(next);
  }
  const [error, setError] = useState(""),
    [zoom, setZoom] = useState(1),
    [busy, wait] = useState(false),
    [saving, saveStatus] = useState(""),
    [loading, load] = useState(true),
    [search, term] = useState("");
  const [designArea, setDesignArea] = useState<string>();
  const [confirm, review] = useState(false),
    [ack, risk] = useState(false),
    [openFind, find] = useState(false),
    [proposal, propose] = useState(file.proposal),
    [notice, expand] = useState(false);
  const row = useData<Obj[]>(tab === "history" ? base + "/versions" : "");
  const [proposalData, setProposalData] = useState<{
    groups: { label: string; targets: string[] }[];
    changes: Obj[];
  }>();
  const [pastSelections, setPastSelections] = useState<Obj[][]>([]);
  const proposalAnchor = useRef(file.anchor);
  const [nextSelections, setNextSelections] = useState<Obj[][]>([]);
  const draftKey = "drafts/edit:" + file.id;
  const readDraft = draftKey + "?actor=" + encodeURIComponent(h.user.id);
  const etag = useRef<string | null>(null),
    writeQueue = useRef(Promise.resolve());
  const [draftError, saveIssue] = useState(""),
    [asCopy, copying] = useState(false);
  const [older, setOlder] = useState<{ base: number; proposal?: string }>(),
    [mergePlan, setMergePlan] = useState<MergePlan>();
  const unsaved = useRef(false);
  const pendingInput = useRef(false);
  const [typing, setTyping] = useState(false);
  const [retryWrite, setRetryWrite] = useState(false);
  const [retryPreview, setRetryPreview] = useState(false);
  const [attempt, retry] = useState(0);
  function activity(active: boolean) {
    pendingInput.current = active;
    setTyping(active);
  }
  useEffect(() => {
    const reconnect = () => {
      if (
        (retryWrite || retryPreview) &&
        !pendingInput.current &&
        !changing.current
      )
        retry((n) => n + 1);
    };
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [retryWrite, retryPreview]);
  function autosave(draft: Obj, serial: number) {
    unsaved.current = true;
    setRetryWrite(false);
    saveStatus(t("Speichert …", "Saving…"));
    writeQueue.current = writeQueue.current
      .then(async () => {
        if (changing.current || serial !== last.current) return;
        const r = await put(draftKey, {
          ...draft,
          _ifMatch: etag.current,
          _owner: h.user.id,
        }).catch(async (err) => {
          // A lost response can leave the exact same draft on the server.
          // Only adopt its token on an identical payload. Never overwrite a conflict.
          if (err.status !== 409 || !draft.base) throw err;
          const current = await call(readDraft);
          const { _etag, ...saved } = current;
          if (!_etag || JSON.stringify(saved) !== JSON.stringify(draft))
            throw err;
          return current;
        });
        etag.current = r._etag ?? null;
        if (serial === last.current) {
          unsaved.current = false;
          saveIssue("");
          saveStatus(t("Entwurf gesichert", "Draft saved"));
        }
      })
      .catch((e: any) => {
        if (serial === last.current) {
          setRetryWrite(!e.status || e.status >= 500);
          saveStatus(
            e.status === 409
              ? t("Konflikt", "Conflict")
              : navigator.onLine
                ? t("Nicht gesichert", "Unsaved")
                : "Offline",
          );
          saveIssue(
            !navigator.onLine || !e.status
              ? t(
                  "Die Verbindung wurde unterbrochen. Der Entwurf bleibt in diesem Fenster geöffnet.",
                  "The connection was lost. Keep this window open to retain your draft.",
                )
              : e.message,
          );
        }
      });
    return writeQueue.current;
  }
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (pendingInput.current || unsaved.current || correcting) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    const close = (e: Event) => {
      if (
        (pendingInput.current || unsaved.current || correcting) &&
        (!(e as CustomEvent).detail || (e as CustomEvent).detail === file.id)
      )
        e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("bob:document-close", close);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("bob:document-close", close);
    };
  }, [file.id, correcting]);
  const changing = useRef(false),
    last = useRef(0),
    dirty = useRef(false);
  const editor = useRef<HTMLElement>(null);
  useEffect(() => {
    const ready = (event: Event) => {
      if ((event as CustomEvent).detail !== file.id) return;
      const active = document.activeElement;
      if (
        loading ||
        !obj ||
        !orig ||
        !!q.error ||
        q.checking ||
        !!error ||
        !!draftError ||
        !!older ||
        !!mergePlan ||
        busy ||
        changing.current ||
        pendingInput.current ||
        unsaved.current ||
        confirm ||
        !!ops.length ||
        !!future.length ||
        !!proposal ||
        !!file.proposal ||
        !!file.source ||
        obj.rev !== file.rev ||
        (active &&
          !["sheet", "document", "slides", "text"].includes(orig.type) &&
          editor.current?.contains(active) &&
          active.matches(
            "textarea:not([readonly]), input:not([readonly]), [contenteditable=true]",
          ))
      )
        event.preventDefault();
    };
    window.addEventListener("bob:document-ready", ready);
    return () => window.removeEventListener("bob:document-ready", ready);
  });
  const placed = file.anchor;
  const canEditFile = !!obj?.actions.includes("edit") && h.can("office");
  const [checked, verify] = useState<Ref>();
  useEffect(() => {
    if (!file.source) return;
    let active = true;
    show("edit");
    select(file.anchor || "");
    find(false);
    term("");
    // Permission and version can change while a previous answer stays on screen.
    // Don't render a cached body before the server has rechecked this visit.
    void q.refetch({ cancelRefetch: false }).then(() => {
      if (active) verify(file);
    });
    return () => {
      active = false;
    };
  }, [file]);
  useEffect(() => {
    if (placed) select(placed);
  }, [placed]);
  useEffect(() => {
    markCell("");
  }, [file.id, file.rev, placed]);
  useEffect(() => {
    if (!obj || !orig) return;
    let alive = true;
    if (!anchor) select(initial(orig));
    if (
      file.source ||
      (obj.expires && !file.proposal) ||
      orig.type === "mesh" ||
      // The server protects draft slots with both rights, even for an
      // empty slot. A granted preview needs neither a draft nor its token.
      !canEditFile ||
      dirty.current
    ) {
      load(false);
      return;
    }
    // Reopening an AI review must resume this user's saved selection, including
    // an empty one. Never take the write token of a different document draft.
    async function openDraft(temporary: boolean) {
      const saved = temporary ? {} : await call(readDraft);
      if (!alive) return;
      if (saved.base && saved.base < file.rev && file.rev === obj?.rev) {
        etag.current = saved._etag ?? null;
        setOlder({ base: saved.base, proposal: saved.proposal });
        saveStatus(t("Konflikt", "Conflict"));
        return;
      }
      const id = file.proposal || (saved.base === file.rev && saved.proposal);
      if (id) {
        if (saved.proposal === id && saved.base === file.rev)
          etag.current = saved._etag ?? null;
        if (obj && obj.rev !== file.rev) {
          propose(id);
          setError(
            t(
              "Dieser Vorschlag bezieht sich auf eine ältere Version.",
              "This proposal refers to an older version.",
            ),
          );
          return;
        }
        const original = await call("edits/" + id);
        if (!alive) return;
        if (original.object !== file.id || original.base !== file.rev)
          throw new Error(t("Veralteter Vorschlag", "Outdated proposal"));
        const resume = saved.proposal === id && saved.base === file.rev;
        if (resume) {
          etag.current = saved._etag ?? null;
          if (typeof saved.proposalAnchor === "string")
            proposalAnchor.current = saved.proposalAnchor;
        } else if (saved._etag)
          saveIssue(
            t(
              "Es gibt einen anderen Entwurf. Öffne die Datei und schließe ihn zuerst ab.",
              "Another draft exists. Open the file and finish that draft first.",
            ),
          );
        setProposalData(original);
        propose(id);
        edit(resume ? saved.changes : original.changes);
        show(
          !resume && file.gridProposal && orig.type === "sheet"
            ? "edit"
            : "changes",
        );
      } else {
        etag.current = saved.base === file.rev ? (saved._etag ?? null) : null;
        if (saved.base === file.rev && saved.changes?.length)
          edit(saved.changes);
      }
    }
    void openDraft(!!obj.expires)
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) load(false);
      });
    return () => {
      alive = false;
    };
  }, [!!obj, file.id, file.rev, file.proposal, canEditFile]);
  useEffect(() => {
    if (loading || !obj) return;
    const serial = ++last.current;
    const abort = new AbortController();
    setRetryPreview(false);
    if (dirty.current) {
      if (obj.expires) unsaved.current = !!ops.length || !!proposal;
      else if (obj.rev === file.rev)
        void autosave(
          ops.length || proposal
            ? {
                base: file.rev,
                changes: ops,
                proposal,
                proposalAnchor: proposal ? proposalAnchor.current : undefined,
              }
            : {},
          serial,
        );
    }
    if (proposal) setPreview(undefined);
    if (!ops.length) {
      setPreview(undefined);
      wait(false);
    } else wait(true);
    const timer = setTimeout(async () => {
      if (changing.current) return;
      if (!ops.length || abort.signal.aborted) return;
      try {
        const data = await call<Obj>(
          base + "/preview",
          "POST",
          { base: file.rev, changes: ops },
          abort.signal,
        );
        if (serial === last.current) {
          setPreview(data);
          setError("");
        }
      } catch (e) {
        if (!abort.signal.aborted && serial === last.current) {
          setRetryPreview(!(e as Obj).status || (e as Obj).status >= 500);
          setError(
            (e as Obj).status
              ? (e as Error).message
              : t("Vorschau nicht erreichbar", "Preview is offline"),
          );
          if ((e as Obj).status === 409) void q.refetch();
        }
      } finally {
        if (serial === last.current) wait(false);
      }
    }, 110);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [ops, loading, attempt]);
  const v = preview?.view || orig;
  const changes = preview?.changes || [];
  function stage(next: Parameters<typeof edit>[0]) {
    // Drop the previous acknowledgement in the same render as the edit.
    // The effect that queues the new PUT may run after the browser paints.
    last.current++;
    dirty.current = true;
    unsaved.current = true;
    saveStatus(t("Speichert …", "Saving…"));
    edit(next);
  }
  function chooseSelection(
    next: Obj[],
    direction: "back" | "forward" | "change" = "change",
  ) {
    if (!proposal || changing.current || confirm) return;
    setPastSelections(
      direction === "back"
        ? pastSelections.slice(0, -1)
        : [...pastSelections.slice(-49), ops],
    );
    setNextSelections(
      direction === "back"
        ? [...nextSelections, ops]
        : direction === "forward"
          ? nextSelections.slice(0, -1)
          : [],
    );
    setPreview(undefined);
    setError("");
    risk(false);
    stage(next);
  }
  const editable = !!(
    obj &&
    !file.source &&
    !older &&
    !mergePlan &&
    obj.rev === file.rev &&
    canEditFile &&
    !v?.readonly
  );
  useEffect(() => {
    function selection(event: Event) {
      const { detail } = event as CustomEvent;
      if (
        detail?.id !== file.id ||
        detail.rev !== file.rev ||
        file.source ||
        file.proposal ||
        !obj ||
        !orig ||
        loading ||
        q.error ||
        q.checking ||
        !obj.actions.includes("use") ||
        tab !== "edit"
      )
        return;
      detail.selection = {
        anchor,
        editable,
        picked: !!anchor && pickedCell === anchor,
      };
    }
    window.addEventListener("bob:office-selection", selection);
    window.dispatchEvent(new Event("bob:office-cursor"));
    return () => {
      window.removeEventListener("bob:office-selection", selection);
      window.dispatchEvent(new Event("bob:office-cursor"));
    };
  }, [
    file,
    obj,
    orig,
    loading,
    q.error,
    q.checking,
    tab,
    anchor,
    editable,
    pickedCell,
  ]);
  function pasteCells(cells: Obj[]) {
    if (!editable || proposal || changing.current || !cells.length) return;
    pasteBatch(cells, ops.length);
    setError("");
    redo([]);
    stage((old) => [...old, ...cells]);
  }
  function apply(op: Obj, previous?: Obj, cancel = false) {
    if (!editable || proposal || changing.current) return;
    if (cancel && (!previous || ops.at(-1) !== previous)) return;
    const marked = textRange(anchor);
    if (marked) select(marked.key);
    redo([]);
    setError("");
    stage((old) => {
      if (previous && old.at(-1) === previous) {
        const rest = old.slice(0, -1);
        return cancel ? rest : [...rest, op];
      }
      return cancel ? old : [...old, op];
    });
  }
  function selectVersion(rev: number) {
    h.show({ ...file, rev, source: false, proposal: undefined, anchor });
  }
  async function compareDraft() {
    await writeQueue.current;
    const result = await post<MergePlan>(base + "/merge", {
      base: file.rev,
      changes: ops,
      _ifMatch: etag.current,
    });
    setMergePlan(result);
  }
  function merged(rev: number, tag: string | null, changes: Obj[]) {
    etag.current = tag;
    dirty.current = false;
    unsaved.current = false;
    setMergePlan(undefined);
    setPreview(undefined);
    edit(changes);
    redo([]);
    saveIssue("");
    setError("");
    saveStatus(tag ? t("Entwurf gesichert", "Draft saved") : "");
    if (rev !== file.rev) selectVersion(rev);
    else show(changes.length ? "changes" : "edit");
    void invalidate(base, "items");
  }
  async function resolveOld(replan: boolean) {
    if (
      !obj ||
      !window.confirm(
        replan
          ? t(
              "Veralteten Vorschlag verwerfen und die aktuelle Datei für einen neuen Auftrag anhängen? Es wird noch nichts gesendet.",
              "Discard the outdated proposal and attach the current file for a new instruction? Nothing is sent now.",
            )
          : t(
              "Den älteren Entwurf endgültig verwerfen?",
              "Permanently discard the older draft?",
            ),
      )
    )
      return;
    const id = older?.proposal || proposal;
    await writeQueue.current;
    if (id)
      await del(
        "edits/" + id + "?ifMatch=" + encodeURIComponent(etag.current ?? ""),
      ).catch((e) => {
        if (e.status !== 404) throw e;
      });
    if (older && !id && etag.current)
      await put(draftKey, { _owner: h.user.id, _ifMatch: etag.current });
    unsaved.current = false;
    dirty.current = false;
    etag.current = null;
    setOlder(undefined);
    setError("");
    saveIssue("");
    saveStatus("");
    const latest = { id: obj.id, name: obj.name, rev: obj.rev, ext };
    h.show(latest);
    if (replan) h.attach(latest, true);
    await invalidate(base, "items", "chats");
  }
  async function discard() {
    await writeQueue.current;
    if (proposal)
      await del(
        "edits/" +
          proposal +
          "?ifMatch=" +
          encodeURIComponent(etag.current ?? ""),
      ).catch((e) => {
        if (e.status !== 404) throw e;
      });
    else if (!obj?.expires && etag.current && !draftError)
      await put(draftKey, { _owner: h.user.id, _ifMatch: etag.current });
    etag.current = null;
    unsaved.current = false;
    dirty.current = false;
    edit([]);
    redo([]);
    setPreview(undefined);
    propose(undefined);
    setProposalData(undefined);
    setPastSelections([]);
    setNextSelections([]);
    show("edit");
    setError("");
    saveIssue("");
    saveStatus("");
    review(false);
    if (file.proposal) h.show({ ...file, proposal: undefined });
    if (proposal) await invalidate("chats");
  }
  async function copyPreview() {
    const data = await post(base + "/preview", {
      base: file.rev,
      changes: ops,
      asCopy: true,
    });
    setPreview(data);
    copying(true);
    risk(false);
    review(true);
  }
  async function commit() {
    if (!ops.length || changing.current || busy || !preview) return;
    await writeQueue.current;
    if (changing.current || (unsaved.current && !obj?.expires && !asCopy)) {
      review(false);
      return;
    }
    changing.current = true;
    saveStatus(t("Speichert …", "Saving…"));
    const advance =
      asCopy || proposal ? undefined : pendingSave(h.user.id, file);
    try {
      const result = await post(base + "/commit", {
        base: file.rev,
        changes: ops,
        proposal,
        decision: true,
        ack,
        _ifMatch: etag.current,
        asCopy,
        project: obj?.project || null,
      });
      unsaved.current = false;
      etag.current = null;
      dirty.current = false;
      edit([]);
      setPreview(undefined);
      review(false);
      propose(undefined);
      advance?.(result.file);
      if (asCopy) h.hide(file.id);
      h.show({
        id: result.file.id,
        name: result.file.name,
        rev: result.rev,
        anchor,
        ext,
      });
      await invalidate(base, "items", "chats");
      good(t("Version gesichert", "Version saved") + " · v" + result.rev);
    } catch (e) {
      setError((e as Error).message);
      review(false);
      saveStatus(t("Nicht gesichert", "Unsaved"));
      void q.refetch();
    } finally {
      changing.current = false;
    }
  }
  const loadingPreview = (
    <OfficeStatus
      ext={file.ext}
      text={t("Dokument wird geöffnet …", "Opening document…")}
    />
  );
  if (file.source && checked !== file) return loadingPreview;
  if (q.error)
    return (
      <div className="pad stack">
        <Issue error={q.error} retry={q.refetch} />
        <button onClick={() => h.hide(file.id)}>
          {t("Schließen", "Close")}
        </button>
      </div>
    );
  if (!obj || !v || loading) return loadingPreview;
  const range = ["document", "slides", "text"].includes(v.type)
    ? textRange(anchor)
    : undefined;
  const props = {
    v,
    anchor: range?.key ?? anchor,
    range,
    select,
    apply,
    activity,
    editable: editable && !proposal && ops.at(-1)?.op !== "design",
    zoom,
    ext,
    query: search,
    changed: new Set<string>(changes.map((x: Obj) => x.target)),
  };
  const type = v.type,
    office = ["docx", "xlsx", "pptx"].includes(ext),
    download = base + "/download?rev=" + file.rev;
  const canDownload = obj.actions.includes("download") && h.can("export");
  const canEditTarget =
    type === "slides"
      ? props.anchor.endsWith(".notes") ||
        /\.(?:r\d+c\d+|v\d+)$/.test(props.anchor) ||
        v.slides.some((s: Obj) =>
          s.shapes.some((o: Obj) => o.id === props.anchor && o.editable),
        )
      : type === "sheet"
        ? !v.sheets.some((s: Obj) =>
            s.charts?.some(
              (chart: Obj) => chart.anchor === anchor && !chart.editable,
            ),
          )
        : true;
  const canOcr =
    !file.source &&
    obj.rev === file.rev &&
    obj.actions.includes("edit") &&
    !ops.length &&
    h.can("knowledge");
  const canStyle = office && editable && !proposal && !typing && !ops.length;
  const canStyleArea = canStyle && canEditTarget && supportsDesign(ext, anchor);
  const taskProject =
    obj.project && h.projects.find((item) => item.id === obj.project);
  const taskSelection =
    tab === "edit" &&
    !h.temp &&
    !obj.expires &&
    h.can("tasks") &&
    (!obj.project || taskProject) &&
    (!h.project || h.project.id === obj.project) &&
    obj.actions.includes("use") &&
    obj.rev === file.rev &&
    !busy &&
    !draftError &&
    !error &&
    !older &&
    !mergePlan &&
    !proposal &&
    !typing &&
    !ops.length &&
    !future.length &&
    taskLocation(file, anchor);
  const styleAction = {
    label: t("Gestaltung wählen", "Choose formatting"),
    icon: Palette,
    click: () => setDesignArea(canStyleArea && tab === "edit" ? anchor : ""),
  };
  const media = ["audio", "video", "mesh", "conversion"].includes(type);
  const options: Record<string, string> = {
    edit:
      editable && !media ? t("Bearbeiten", "Edit") : t("Vorschau", "Preview"),
  };
  if (office) options.print = t("Druckansicht", "Print view");
  if (editable && !media)
    options.changes =
      t("Änderungen", "Changes") +
      (changes.length ? " (" + changes.length + ")" : "");
  options.history = t("Versionen", "Versions");
  const compact = office || ["csv", "tsv"].includes(ext);
  const canShare =
    !file.source &&
    !obj.expires &&
    obj.rev === file.rev &&
    obj.owner === h.user.id &&
    !obj.meta.team &&
    h.can("share");
  const suffix =
    ext && obj.name.toLowerCase().endsWith("." + ext)
      ? obj.name.slice(-ext.length - 1)
      : "";
  const canUse = obj.actions.includes("use");
  const analyze =
    canUse && h.can("office") && ["xlsx", "csv", "tsv"].includes(ext);
  const zoomLabel = Math.round(zoom * 100) + " %";
  return (
    <section
      ref={editor}
      aria-busy={q.checking}
      style={q.checking ? { visibility: "hidden" } : undefined}
      className={"editor" + (compact ? " docCompact" : "")}
    >
      <header className="docHead">
        <div className="docIdentity" title={obj.name}>
          <KindIcon ext={ext} />
          <strong className="ellipsis">
            {suffix ? obj.name.slice(0, -suffix.length) : obj.name}
          </strong>
          {suffix && <b className="docSuffix">{suffix}</b>}
          <small
            role="status"
            className={exporting || busy || ops.length ? "docWorking" : ""}
          >
            {!editable && !media && (
              <Eye aria-label={t("Nur anzeigen", "View only")} />
            )}
            {file.source && t("Quelle · ", "Source · ")}v{file.rev} ·{" "}
            {correcting ? (
              t("Korrektur offen", "Correction pending")
            ) : exporting ? (
              <OfficeStatus
                inline
                text={t("PDF wird erstellt …", "Preparing PDF…")}
              />
            ) : typing ? (
              t("Eingabe …", "Typing…")
            ) : busy ? (
              <OfficeStatus
                inline
                text={t("Änderungen werden geprüft …", "Checking edits…")}
              />
            ) : proposal ||
              ops.length ||
              older ||
              draftError ||
              unsaved.current ? (
              obj.expires ? (
                t("Nur in diesem Fenster", "In this window only")
              ) : (
                saving || t("Entwurf", "Draft")
              )
            ) : obj.rev === file.rev ? (
              t("Gesichert", "Saved")
            ) : (
              t("Historisch", "Historical")
            )}
          </small>
        </div>
        {compact && (
          <Drop
            align="end"
            trigger={
              <button
                className="docZoom quiet"
                aria-label={"Zoom " + zoomLabel}
              >
                {zoomLabel}
                <ChevronDown />
              </button>
            }
            items={[
              {
                label: t("Vergrößern", "Zoom in"),
                icon: Plus,
                disabled: zoom >= 2.4,
                click: () =>
                  setZoom(Math.min(240, Math.round(zoom * 100) + 10) / 100),
              },
              {
                label: t("Verkleinern", "Zoom out"),
                icon: Minus,
                disabled: zoom <= 0.6,
                click: () =>
                  setZoom(Math.max(60, Math.round(zoom * 100) - 10) / 100),
              },
              ...[60, 75, 90, 100, 110, 125, 150, 175, 200, 240].map((n) => ({
                label: n + " %",
                selected: Math.round(zoom * 100) === n,
                click: () => setZoom(n / 100),
              })),
            ]}
          />
        )}
        <div className="docActions">
          {canDownload && (
            <Drop
              align="end"
              trigger={
                <Icon label={t("Herunterladen", "Download")}>
                  <Download />
                </Icon>
              }
              items={[
                { label: obj.name, click: () => save(download, obj.name) },
                ...(["csv", "tsv"].includes(ext)
                  ? ["csv", "tsv"].map((fmt) => ({
                      label: t(
                        "Sichere " + fmt.toUpperCase() + "-Datei",
                        "Safe " + fmt.toUpperCase() + " file",
                      ),
                      click: () =>
                        save(
                          download + "&format=" + fmt,
                          obj.name.replace(/\.\w+$/, "." + fmt),
                        ),
                    }))
                  : []),
                (office || ["csv", "tsv", "md", "txt"].includes(ext)) && {
                  label: "PDF",
                  disabled: exporting,
                  click: async () => {
                    setExporting(true);
                    try {
                      await save(
                        download + "&format=pdf",
                        obj.name.replace(/\.\w+$/, ".pdf"),
                      );
                    } finally {
                      setExporting(false);
                    }
                  },
                },
                ["csv", "tsv"].includes(ext) && {
                  label: "XLSX",
                  click: () =>
                    save(
                      download + "&format=xlsx",
                      obj.name.replace(/\.\w+$/, ".xlsx"),
                    ),
                },
                type !== "conversion" &&
                  (ext !== "pdf" || obj.actions.includes("use")) && {
                    label: t("Extrahierter Text", "Extracted text"),
                    click: () =>
                      save(download + "&format=txt", obj.name + ".txt"),
                  },
              ]}
            />
          )}
          {canShare && (
            <button
              className="quiet docShare"
              aria-label={t("Teilen", "Share")}
              title={t("Teilen", "Share")}
              onClick={() => h.open("share", { o: obj })}
            >
              <Share />
              <span>{t("Teilen", "Share")}</span>
            </button>
          )}
          <Drop
            align="end"
            trigger={
              <Icon label={t("Dokumentoptionen", "Document options")}>
                <SlidersHorizontal />
              </Icon>
            }
            items={[
              ...Object.entries(options).map(([key, label]) => ({
                label,
                selected: tab === key,
                icon:
                  key === "history"
                    ? History
                    : key === "print"
                      ? Printer
                      : key === "changes"
                        ? FileDiff
                        : editable
                          ? Pencil
                          : Eye,
                click: () => show(key),
              })),
              !media && {
                label: openFind
                  ? t("Suche schließen", "Close search")
                  : t("Suchen", "Search"),
                icon: Search,
                click: () => {
                  find(!openFind);
                  term("");
                },
              },
              analyze && {
                label: t("Tabellen analysieren", "Analyze tables"),
                icon: FileCog,
                disabled: !!ops.length,
                click: () => h.open("analysis", { file }),
              },
              canStyle && styleAction,
            ]}
          />
        </div>
        <Icon
          label={
            full
              ? t("Vollbild verlassen", "Exit full screen")
              : t("Vollbild", "Full screen")
          }
          onClick={toggle}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </Icon>
        <Icon
          label={t("Datei schließen", "Close document")}
          onClick={() => h.hide(file.id)}
        >
          <X />
        </Icon>
      </header>
      {!compact && <Tabs tabs={options} value={tab} change={show} />}
      {!media &&
        (!compact || !!ops.length || !!future.length || !!proposal) && (
          <div className="docTools">
            {!compact && (
              <>
                {analyze && (
                  <Icon
                    label={t("Tabellen analysieren", "Analyze tables")}
                    disabled={ops.length > 0}
                    onClick={() => h.open("analysis", { file })}
                  >
                    <FileCog />
                  </Icon>
                )}
                <Icon
                  label={t("Suchen", "Search")}
                  onClick={() => {
                    find(!openFind);
                    term("");
                  }}
                >
                  <Search />
                </Icon>
                <Icon
                  label={t("Verkleinern", "Zoom out")}
                  disabled={zoom <= 0.6}
                  onClick={() => setZoom(zoom - 0.1)}
                >
                  <Minus />
                </Icon>
                <button className="quiet zoom" onClick={() => setZoom(1)}>
                  {Math.round(zoom * 100)}%
                </button>
                <Icon
                  label={t("Vergrößern", "Zoom in")}
                  disabled={zoom >= 2.4}
                  onClick={() => setZoom(zoom + 0.1)}
                >
                  <Plus />
                </Icon>
              </>
            )}
            {compact && options.changes && (
              <Icon
                label={tab === "changes" ? options.edit : options.changes}
                className={proposal && tab !== "changes" ? "reviewToggle" : ""}
                onClick={() => show(tab === "changes" ? "edit" : "changes")}
              >
                <FileDiff />
                {proposal && tab !== "changes" && (
                  <span className="reviewLabel">
                    {t("Änderungen", "Changes")}
                  </span>
                )}
              </Icon>
            )}
            {editable && (
              <>
                <Icon
                  label={t("Rückgängig", "Undo")}
                  disabled={
                    !!correcting ||
                    (proposal ? !pastSelections.length : !ops.length)
                  }
                  onClick={() => {
                    if (proposal)
                      return chooseSelection(pastSelections.at(-1)!, "back");
                    const [remaining, last] = splitUndo(ops);
                    redo([...future, last]);
                    stage(remaining);
                    setError("");
                  }}
                >
                  <Undo2 />
                </Icon>
                <Icon
                  label={t("Wiederholen", "Redo")}
                  disabled={
                    !!correcting ||
                    (proposal ? !nextSelections.length : !future.length)
                  }
                  onClick={() => {
                    if (proposal)
                      return chooseSelection(nextSelections.at(-1)!, "forward");
                    stage([...ops, ...future.at(-1)!]);
                    redo(future.slice(0, -1));
                  }}
                >
                  <Redo2 />
                </Icon>
              </>
            )}
            <span className="grow" />
            {(ops.length > 0 || !!proposal) && (
              <>
                <button
                  className="quiet danger"
                  disabled={!!correcting}
                  aria-label={t("Verwerfen", "Discard")}
                  title={t("Verwerfen", "Discard")}
                  onClick={() => {
                    if (
                      type !== "board" ||
                      window.confirm(
                        t(
                          "Whiteboard-Entwurf verwerfen?",
                          "Discard the whiteboard draft?",
                        ),
                      )
                    )
                      run(discard);
                  }}
                >
                  {type === "board" ? (
                    <>
                      <FileX2 className="boardDiscard" />
                      <span>{t("Verwerfen", "Discard")}</span>
                    </>
                  ) : (
                    t("Verwerfen", "Discard")
                  )}
                </button>
                <button
                  className="primary"
                  disabled={
                    typing ||
                    busy ||
                    !!correcting ||
                    !ops.length ||
                    !preview ||
                    !!error ||
                    !!draftError ||
                    obj.rev !== file.rev
                  }
                  onClick={() => {
                    copying(false);
                    risk(false);
                    review(true);
                  }}
                >
                  <Save />
                  {proposal ? t("Annehmen", "Accept") : t("Speichern", "Save")}
                </button>
              </>
            )}
          </div>
        )}
      {!media && openFind && <Find value={search} onChange={term} autoFocus />}
      {error && !(draftError && retryPreview) && (
        <Issue
          error={error}
          retry={retryPreview ? () => retry((n) => n + 1) : undefined}
        />
      )}
      {draftError && (
        <Issue
          error={draftError}
          retry={retryWrite ? () => retry((n) => n + 1) : undefined}
        />
      )}
      {older && (
        <div className="notice" role="status">
          {t(
            "Ein älterer Entwurf ist noch offen.",
            "An older draft is still open.",
          )}{" "}
          · v{older.base}
          {!older.proposal && (
            <button className="link" onClick={() => selectVersion(older.base)}>
              {t("Älteren Entwurf öffnen", "Open older draft")}
            </button>
          )}
          <Action onRun={() => resolveOld(false)}>
            {t("Älteren Entwurf verwerfen", "Discard older draft")}
          </Action>
        </div>
      )}
      {!file.source &&
        obj.actions.includes("edit") &&
        h.can("office") &&
        (older?.proposal || (proposal && obj.rev !== file.rev)) && (
          <Action disabled={!!correcting} onRun={() => resolveOld(true)}>
            {t(
              "Mit aktueller Datei neu planen",
              "Plan again with the latest file",
            )}
          </Action>
        )}
      {!file.source &&
        !proposal &&
        !obj.expires &&
        obj.actions.includes("edit") &&
        h.can("office") &&
        (error || draftError || obj.rev !== file.rev) &&
        ops.length > 0 &&
        ["docx", "pptx", "xlsx", "csv", "tsv"].includes(ext) &&
        ops.every((op) => !op.op || op.op === "set") && (
          <Action disabled={!!correcting || busy} onRun={compareDraft}>
            {t(
              "Änderungen vergleichen und zusammenführen",
              "Compare and merge changes",
            )}
          </Action>
        )}
      {(error || draftError || obj.rev !== file.rev) &&
        ops.length > 0 &&
        canDownload &&
        h.can("upload") && (
          <Action
            disabled={!!correcting || (!!proposal && obj.rev !== file.rev)}
            onRun={copyPreview}
          >
            {t("Als separate Kopie prüfen", "Review as a separate copy")}
          </Action>
        )}
      {obj.rev !== file.rev && (
        <button className="link" onClick={() => selectVersion(obj.rev)}>
          {t("Aktuellen Stand öffnen", "Open latest")} · v{obj.rev}
        </button>
      )}
      {file.source && obj.rev === file.rev && (
        <button className="link" onClick={() => selectVersion(file.rev)}>
          {t("Zur Datei und meinen Entwürfen", "Open file and my drafts")}
        </button>
      )}
      {v.warnings.length > 0 && (
        <button className="notice" onClick={() => expand(!notice)}>
          {notice
            ? v.warnings.join(" · ")
            : t("Formathinweise", "Format notes") +
              " (" +
              v.warnings.length +
              ")"}
        </button>
      )}
      <Isolate key={tab}>
        {tab === "changes" ? (
          <div className="pad scroll stack">
            {proposal && proposalData ? (
              <ChangeReview
                key={proposal}
                original={proposalData.changes}
                groups={proposalData.groups}
                selected={ops}
                changes={changes}
                correcting={correcting}
                onCorrect={setCorrecting}
                disabled={!!draftError || !editable || confirm}
                onSelect={chooseSelection}
                onPreview={
                  preview && !draftError
                    ? (scope) => {
                        if (scope) select(scope);
                        show("edit");
                      }
                    : undefined
                }
              />
            ) : ops.length ? (
              <>
                <h3>
                  {t("Entwurf gegen", "Draft compared with")} v{file.rev}
                </h3>
                {type !== "board" &&
                  ops.map((op, i) => (
                    <div className="diffEdit" key={i}>
                      <span className="grow">{op.target}</span>
                      {!op.op && (
                        <input
                          aria-label={op.target}
                          defaultValue={str(op.value)}
                          onBlur={(e) => {
                            if (e.target.value !== str(op.value)) {
                              stage(
                                ops.map((v, n) =>
                                  n === i ? { ...v, value: e.target.value } : v,
                                ),
                              );
                            }
                          }}
                        />
                      )}
                      <Icon
                        label={t("Änderung entfernen", "Remove change")}
                        onClick={() => {
                          stage(ops.filter((_, n) => n !== i));
                        }}
                      >
                        <Trash2 />
                      </Icon>
                    </div>
                  ))}
                <Difference changes={changes} />
              </>
            ) : (
              <p>
                {t("Keine ungespeicherten Änderungen.", "No pending edits.")}
              </p>
            )}
          </div>
        ) : tab === "history" ? (
          <div className="pad scroll dataList versionHistory">
            {row.error ? (
              <Issue error={row.error} retry={row.refetch} />
            ) : (
              row.data &&
              row.data.length > 1 && (
                <VersionCompare file={file} versions={row.data} />
              )
            )}
            {!row.error &&
              row.data?.map((x) => (
                <div key={x.rev} className="entry">
                  <button className="grow" onClick={() => selectVersion(x.rev)}>
                    <div className="entryName">
                      <strong>
                        v{x.rev} · {x.author}
                      </strong>
                      <small>
                        {date(x.created)} · {size(x.size)}
                      </small>
                      <small>{x.note}</small>
                    </div>
                  </button>
                  {!file.source &&
                    x.rev !== obj.rev &&
                    obj.actions.includes("edit") && (
                      <Action
                        disabled={!!ops.length || !!proposal || !!future.length}
                        onRun={async () => {
                          if (confirmRestore()) {
                            const r = await post(base + "/restore", {
                              base: obj.rev,
                              rev: x.rev,
                            });
                            selectVersion(r.rev);
                            await invalidate(base, "items");
                          }
                        }}
                      >
                        <RefreshCw />
                        {t("Wiederherstellen", "Restore")}
                      </Action>
                    )}
                </div>
              ))}
          </div>
        ) : tab === "print" ? (
          <>
            <p className="caption">
              v{file.rev} · {t("Gespeicherte Druckansicht", "Saved print view")}
            </p>
            <PDF
              {...props}
              anchor={printPage}
              select={setPrintPage}
              file={file}
              editable={false}
            />
          </>
        ) : type === "board" || type === "mesh" ? (
          <CanvasWorkspace
            {...props}
            file={file}
            original={orig}
            ops={ops}
            canDownload={canDownload}
            setZoom={setZoom}
          />
        ) : type === "sheet" ? (
          <Grid
            {...props}
            select={(target) => {
              select(target);
              markCell(target);
            }}
            traceSource={
              ext === "xlsx" &&
              !typing &&
              !busy &&
              !draftError &&
              (!ops.length || preview)
                ? {
                    file,
                    original: preview ? orig : undefined,
                    allowPrevious: !file.source && obj.actions.includes("view"),
                  }
                : undefined
            }
            clipboard={{ copy: canDownload, paste: pasteCells }}
            csvFile={
              ["csv", "tsv"].includes(ext) &&
              obj.actions.includes("use") &&
              h.can("office")
                ? {
                    id: file.id,
                    rev: file.rev,
                    download: canDownload,
                    dirty:
                      !!ops.length ||
                      typing ||
                      !!proposal ||
                      busy ||
                      !!q.checking,
                  }
                : undefined
            }
          />
        ) : type === "document" ? (
          <Word {...props} />
        ) : type === "slides" ? (
          <Slides {...props} />
        ) : type === "pdf" ? (
          <PDF
            {...props}
            file={file}
            ocrAllowed={canOcr}
            canDownload={canDownload}
            canUse={obj.actions.includes("use")}
            ops={ops}
          />
        ) : type === "text" ? (
          <TextEditor
            {...props}
            codeSource={
              canDownload &&
              !obj.expires &&
              obj.rev === file.rev &&
              obj.actions.includes("use") &&
              (obj.project ?? null) === (h.project?.id ?? null)
                ? {
                    id: obj.id,
                    name: obj.name,
                    rev: file.rev,
                    local: !!obj.local,
                  }
                : undefined
            }
          />
        ) : (
          <div className="mediaView scroll pad stack">
            {type === "image" ? (
              <>
                <img
                  style={{ width: zoom * 100 + "%" }}
                  src={url(base + "/preview?rev=" + file.rev)}
                  alt={file.name}
                />
                {v.ocrText && (
                  <details className="expand recognition" open>
                    <summary>
                      {t("OCR · am Bild prüfen", "OCR · check against image")}
                    </summary>
                    <pre>{v.ocrText}</pre>
                  </details>
                )}
                {h.catalog.services.ocr && obj.actions.includes("use") && (
                  <button
                    onClick={() =>
                      h.open("helper", {
                        body: {
                          kind: "ocr",
                          source: file.id,
                          rev: file.rev,
                          page: 1,
                          local: h.local,
                        },
                      })
                    }
                  >
                    {t("OCR mit Modell", "OCR with model")}
                  </button>
                )}
                {canOcr && !v.ocrText && (
                  <Action
                    onRun={async () => {
                      const r = await post(base + "/ocr", { rev: file.rev });
                      await invalidate(base, "items");
                      h.open("extraction", { text: r.text, title: "OCR" });
                    }}
                  >
                    {t("Text erkennen", "Recognize text")} (OCR)
                  </Action>
                )}
              </>
            ) : type === "audio" || type === "video" ? (
              <Timeline
                key={file.id + ":" + file.rev}
                file={file}
                obj={obj}
                editable={editable}
                select={select}
              />
            ) : (
              <OfficeImport
                file={file}
                obj={obj}
                target={v.target}
                permitted={
                  !file.source &&
                  canDownload &&
                  obj.actions.includes("use") &&
                  h.can("office") &&
                  h.can("upload")
                }
                onImport={async (replace) => {
                  const r = await post(base + "/convert", {
                    rev: file.rev,
                    project: obj.project ?? null,
                  });
                  if (editor.current?.isConnected) {
                    if (replace && !replace(r))
                      good(
                        t(
                          "Kopie gespeichert. Der Entwurf hat sich geändert. Der Anhang bleibt unverändert.",
                          "Copy saved. The draft changed. Its attachment was left unchanged.",
                        ),
                      );
                    else h.show(r);
                  }
                  await invalidate("items");
                }}
              />
            )}
          </div>
        )}
      </Isolate>
      <footer className="docFoot">
        {compact && (
          <>
            {tab !== "edit" ? (
              <Icon label={options.edit} onClick={() => show("edit")}>
                {editable ? <Pencil /> : <Eye />}
              </Icon>
            ) : (
              office && (
                <Icon label={options.print} onClick={() => show("print")}>
                  <Printer />
                </Icon>
              )
            )}
            {analyze && (
              <Icon
                label={t("Tabellen analysieren", "Analyze tables")}
                disabled={!!ops.length}
                onClick={() => h.open("analysis", { file })}
              >
                <FileCog />
              </Icon>
            )}
            <Icon label={options.history} onClick={() => show("history")}>
              <History />
            </Icon>
          </>
        )}
        <span className="ellipsis">
          {type === "conversion"
            ? t("Original", "Original")
            : ops.length
              ? t("Entwurf", "Draft")
              : anchor}
        </span>
        {canUse ? (
          <button
            aria-label={t("Im Chat fragen", "Ask in chat")}
            disabled={!!ops.length || type === "conversion"}
            title={t(
              "Auswahl der bestätigten Version verwenden",
              "Use selected saved version",
            )}
            onClick={() =>
              h.attach({ id: file.id, name: file.name, rev: file.rev, anchor })
            }
          >
            <MessageCircleQuestion />
            <b>{t("Im Chat fragen", "Ask in chat")}</b>
          </button>
        ) : (
          !canEditFile && (
            <small className="viewOnly">
              <Eye size={14} aria-hidden />
              {t("Nur anzeigen", "View only")}
            </small>
          )
        )}
        {canUse && editable && proposal ? (
          <Action
            disabled={!!correcting || !!draftError || !!error || busy}
            onRun={async () => {
              if (
                !window.confirm(
                  t(
                    "Vorschlag mit deinen Korrekturen verwerfen und die gespeicherte Version für eine neue Anfrage in den Chat legen?",
                    "Discard this proposal and your corrections, and attach the saved version for a new request?",
                  ),
                )
              )
                return;
              await discard();
              if (full) toggle();
              h.attach(
                {
                  id: file.id,
                  name: file.name,
                  rev: file.rev,
                  anchor: proposalAnchor.current,
                },
                true,
              );
            }}
          >
            <RefreshCw />
            {t("Neu anfragen", "Request revision")}
          </Action>
        ) : (
          canUse &&
          editable &&
          canEditTarget &&
          ["sheet", "document", "slides", "text"].includes(type) && (
            <button
              className="primary"
              aria-label={t("Mit KI bearbeiten", "Edit with AI")}
              disabled={!!ops.length}
              onClick={() => h.attach({ ...file, anchor }, true)}
            >
              <Pencil />
              <b>{t("Mit KI bearbeiten", "Edit with AI")}</b>
            </button>
          )
        )}
        {(taskSelection ||
          (editable &&
            (canUse || canStyleArea) &&
            canEditTarget &&
            ["sheet", "document", "slides", "text"].includes(type))) &&
          !proposal &&
          !ops.length &&
          !typing &&
          !!anchor && (
            <Drop
              align="end"
              trigger={
                <Icon label={t("Aktionen zur Auswahl", "Selection actions")}>
                  <ChevronDown />
                </Icon>
              }
              items={[
                ...(canUse && editable && canEditTarget
                  ? actionsFor(v, anchor)
                  : []
                ).map((action) => ({
                  label: action.label,
                  click: () =>
                    h.attach(
                      { id: file.id, name: file.name, rev: file.rev, anchor },
                      action.edit,
                      action.text,
                    ),
                  focusAfter: () =>
                    document.querySelector<HTMLTextAreaElement>(
                      ".chat textarea",
                    ),
                })),
                canStyleArea && styleAction,
                taskSelection && {
                  label: t("Auswahl überwachen", "Watch selection"),
                  icon: CalendarClock,
                  click: () =>
                    h.open("task", {
                      selection: taskSelection,
                      text: t("Beobachte die Auswahl", "Monitor the selection"),
                      relatedFile: file.id,
                      project: taskProject || undefined,
                      local: !!obj.local || h.local,
                    }),
                },
                canUse &&
                  canStyleArea && {
                    label: t(
                      "Auswahl mit KI gestalten",
                      "Format selection with AI",
                    ),
                    click: () =>
                      h.attach(
                        { id: file.id, name: file.name, rev: file.rev, anchor },
                        true,
                        t(
                          "Gestalte nur die markierte Auswahl.",
                          "Format only the selection.",
                        ),
                      ),
                    focusAfter: () =>
                      document.querySelector<HTMLTextAreaElement>(
                        ".chat textarea",
                      ),
                  },
              ]}
            />
          )}
      </footer>
      {canStyle && designArea !== undefined && (
        <OfficeDesign
          area={designArea}
          ext={ext}
          close={() => setDesignArea(undefined)}
          preview={(op) => {
            setDesignArea(undefined);
            show("edit");
            apply(op);
          }}
        />
      )}
      {mergePlan && (
        <MergeDraft
          file={file}
          owner={h.user.id}
          plan={mergePlan}
          close={() => setMergePlan(undefined)}
          merged={merged}
        />
      )}
      {confirm && (
        <Modal
          title={t("Änderungen übernehmen", "Accept changes")}
          close={() => review(false)}
          size="medium"
        >
          <div className="stack">
            <strong>
              {file.name} · v{file.rev} →{" "}
              {asCopy ? t("Neue Kopie", "New copy") : "v" + (file.rev + 1)}
            </strong>
            {proposalData && ops.length < proposalData.changes.length && (
              <p>
                {t(
                  `Du übernimmst ${ops.length} von ${proposalData.changes.length} direkten Änderungen. Die übrigen werden verworfen.`,
                  `You are accepting ${ops.length} of ${proposalData.changes.length} direct changes. The rest will be discarded.`,
                )}
              </p>
            )}
            {asCopy && (
              <p>
                {obj.project
                  ? t(
                      "Die neue Datei bleibt im gleichen Projekt und ist für dessen Mitglieder sichtbar.",
                      "The copy stays in this project and is visible to its members.",
                    )
                  : t(
                      "Die neue Datei bleibt privat. Der aktuelle Stand des Originals bleibt erhalten.",
                      "The copy stays private. The original remains unchanged.",
                    )}
              </p>
            )}
            <Difference changes={changes} />
            {!!v.warnings.length && (
              <CheckBox
                value={ack}
                onChange={risk}
                label={
                  t("Hinweise geprüft", "I reviewed these notes") +
                  " · " +
                  v.warnings.join(" · ")
                }
              />
            )}
            <div className="formbuttons">
              <button onClick={() => review(false)}>
                {t("Abbrechen", "Cancel")}
              </button>
              <Action
                className="primary"
                disabled={!!v.warnings.length && !ack}
                onRun={commit}
              >
                <Check />
                {t("Version speichern", "Save version")}
              </Action>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
function confirmRestore() {
  return window.confirm(
    t("Als neue Version wiederherstellen?", "Restore as a new version?"),
  );
}
export default function Documents({
  full,
  toggle,
}: {
  full: boolean;
  toggle: () => void;
}) {
  const h = useHub();
  return (
    <div className="docContainer">
      <DocumentTabs />
      {h.docs.map((file) => (
        <div
          className="docInstance"
          id={"file-panel-" + file.id}
          tabIndex={-1}
          hidden={file.id !== h.doc?.id}
          key={
            file.id +
            "-" +
            file.rev +
            "-" +
            (file.proposal || "") +
            (file.source ? "-source" : "")
          }
        >
          <Editor file={file} full={full} toggle={toggle} />
        </div>
      ))}
    </div>
  );
}

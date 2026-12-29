import { useEffect, useRef, useState, Component, type ReactNode } from "react";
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
} from "lucide-react";
import { useHub } from "./state";
import ChangeReview from "./ChangeReview";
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
import Timeline from "./Timeline";
import { Word, Slides, PDF, TextEditor } from "./Editors";
import OfficeStatus from "./OfficeStatus";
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
            <b>{c.target}</b>
            <span className={"tag " + (c.direct ? "warn" : "")}>
              {c.direct ? t("Direkt", "Direct") : t("Berechnet", "Calculated")}
            </span>
          </div>
          {c.before === c.value &&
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
    q = useData<Obj>(base + "/view?rev=" + file.rev);
  const data = q.data,
    obj = data?.file as Item | undefined,
    orig = data?.view,
    ext = obj?.meta.ext;
  const [ops, edit] = useState<Obj[]>([]),
    [future, redo] = useState<Obj[]>([]),
    [preview, setPreview] = useState<Obj>(),
    [printPage, setPrintPage] = useState("PDF1"),
    [exporting, setExporting] = useState(false),
    [tab, setTab] = useState("edit"),
    [correcting, setCorrecting] = useState<string>(),
    [anchor, select] = useState(file.anchor || "");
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
  const etag = useRef<string | null>(null),
    writeQueue = useRef(Promise.resolve());
  const [draftError, saveIssue] = useState(""),
    [asCopy, copying] = useState(false);
  const unsaved = useRef(false);
  function autosave(draft: Obj, serial: number) {
    unsaved.current = true;
    saveStatus(t("Speichert …", "Saving…"));
    writeQueue.current = writeQueue.current
      .then(async () => {
        if (changing.current) return;
        const r = await put(draftKey, {
          ...draft,
          _ifMatch: etag.current,
          _owner: h.user.id,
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
          saveStatus(
            e.status === 409
              ? t("Konflikt", "Conflict")
              : navigator.onLine
                ? t("Nicht gesichert", "Unsaved")
                : "Offline",
          );
          saveIssue(e.message);
        }
      });
    return writeQueue.current;
  }
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (unsaved.current || correcting) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    const close = (e: Event) => {
      if (
        (unsaved.current || correcting) &&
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
        !!error ||
        !!draftError ||
        busy ||
        changing.current ||
        unsaved.current ||
        confirm ||
        !!ops.length ||
        !!future.length ||
        !!proposal ||
        !!file.proposal ||
        !!file.source ||
        obj.rev !== file.rev ||
        (active &&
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
    if (!obj || !orig) return;
    let alive = true;
    if (!anchor) select(initial(orig));
    if (
      file.source ||
      (obj.expires && !file.proposal) ||
      orig.type === "mesh" ||
      (orig.type === "board" &&
        (!obj.actions.includes("edit") || !h.can("office")))
    ) {
      load(false);
      return;
    }
    // Reopening an AI review must resume this user's saved selection, including
    // an empty one. Never take the write token of a different document draft.
    async function openDraft(temporary: boolean) {
      const saved = temporary ? {} : await call(draftKey);
      if (!alive) return;
      const id = file.proposal || (saved.base === file.rev && saved.proposal);
      if (id) {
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
        etag.current = saved._etag ?? null;
        if (saved.base === file.rev && saved.changes?.length)
          edit(saved.changes);
        else if (saved.changes?.length && obj?.rev === file.rev)
          setError(
            t(
              "Älterer Entwurf vorhanden. Die Basis wurde inzwischen geändert.",
              "Older draft detected. Its base version changed.",
            ),
          );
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
  }, [!!obj, file.id, file.rev, file.proposal]);
  useEffect(() => {
    if (loading || !obj) return;
    const serial = ++last.current;
    const abort = new AbortController();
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
          setError((e as Error).message);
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
  }, [ops, loading]);
  const v = preview?.view || orig;
  const changes = preview?.changes || [];
  function chooseSelection(
    next: Obj[],
    direction: "back" | "forward" | "change" = "change",
  ) {
    if (!proposal || changing.current || confirm) return;
    dirty.current = true;
    unsaved.current = true;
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
    edit(next);
  }
  const editable = !!(
    obj &&
    !file.source &&
    obj.rev === file.rev &&
    h.can("office") &&
    obj.actions.includes("edit") &&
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
        !obj.actions.includes("use") ||
        tab !== "edit"
      )
        return;
      detail.selection = { anchor, editable };
    }
    window.addEventListener("bob:office-selection", selection);
    return () => window.removeEventListener("bob:office-selection", selection);
  }, [file, obj, orig, loading, q.error, tab, anchor, editable]);
  function apply(op: Obj) {
    if (!editable || proposal) return;
    dirty.current = true;
    redo([]);
    setError("");
    edit((old) => [...old, op]);
  }
  function selectVersion(rev: number) {
    h.show({ ...file, rev, source: false, proposal: undefined, anchor });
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
  const props = {
    v,
    anchor,
    select,
    apply,
    editable: editable && !proposal,
    zoom,
    ext,
    query: search,
    changed: new Set<string>(changes.map((x: Obj) => x.target)),
  };
  const type = v.type,
    office = ["docx", "xlsx", "pptx"].includes(ext),
    download = base + "/download?rev=" + file.rev;
  const canDownload = obj.actions.includes("download") && h.can("export");
  const canOcr =
    !file.source &&
    obj.rev === file.rev &&
    obj.actions.includes("edit") &&
    !ops.length &&
    h.can("knowledge");
  const media = type === "audio" || type === "video" || type === "mesh";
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
  const analyze = h.can("office") && ["xlsx", "csv", "tsv"].includes(ext);
  const zoomLabel = Math.round(zoom * 100) + " %";
  return (
    <section ref={editor} className={"editor" + (compact ? " docCompact" : "")}>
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
            ) : busy ? (
              <OfficeStatus
                inline
                text={t("Änderungen werden geprüft …", "Checking edits…")}
              />
            ) : proposal || ops.length ? (
              saving || t("Entwurf", "Draft")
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
                {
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
                  <span className="reviewLabel">{t("Auswahl", "Select")}</span>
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
                    dirty.current = true;
                    redo([...future, ops.at(-1)!]);
                    edit(ops.slice(0, -1));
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
                    dirty.current = true;
                    edit([...ops, future.at(-1)!]);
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
      {error && <Issue error={error} />}
      {draftError && <Issue error={draftError} />}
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
                              dirty.current = true;
                              edit(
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
                          dirty.current = true;
                          edit(ops.filter((_, n) => n !== i));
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
          <Grid {...props} />
        ) : type === "document" ? (
          <Word {...props} />
        ) : type === "slides" ? (
          <Slides {...props} />
        ) : type === "pdf" ? (
          <PDF {...props} file={file} ocrAllowed={canOcr} />
        ) : type === "text" ? (
          <TextEditor {...props} />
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
              <Action
                onRun={async () => {
                  const r = await post(base + "/convert");
                  h.show(r);
                  await invalidate("items");
                }}
              >
                {t("Als Kopie importieren", "Import a copy")} · {v.target}
              </Action>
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
          {ops.length ? t("Entwurf", "Draft") : anchor}
        </span>
        <button
          aria-label={t("Im Chat fragen", "Ask in chat")}
          disabled={!!ops.length}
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
        {editable && proposal ? (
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
          editable &&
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
      </footer>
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
      {h.docs.length > 1 && (
        <div className="docTabs">
          {h.docs.map((f) => (
            <div key={f.id} className="row">
              <button
                className="quiet"
                aria-pressed={f.id === h.doc?.id}
                onClick={() => h.show(f)}
              >
                <span className="ellipsis">{f.name}</span>
              </button>
              <Icon
                label={t("Schließen", "Close")}
                onClick={() => h.hide(f.id)}
              >
                <X />
              </Icon>
            </div>
          ))}
        </div>
      )}
      {h.docs.map((file) => (
        <div
          className="docInstance"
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

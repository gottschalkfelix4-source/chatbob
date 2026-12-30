import { useEffect, useRef, useState, lazy, Suspense } from "react";
import {
  type Obj,
  type List,
  type Item,
  type Ref,
  t,
  good,
  run,
  post,
  patch,
  del,
  save,
  call,
  fail,
  url,
  date,
  size,
  invalidate,
  useData,
} from "./api";
import { useHub } from "./state";
import {
  FileProgress,
  readyState,
  sendFile,
  type UploadProgress,
} from "./FileUpload";
import { ProtectedPreview } from "./ProtectedPreview";
import { Page } from "./Page";
import { StartTeam } from "./TeamStart";
import ProjectTasks from "./ProjectTasks";
import {
  Field,
  Find,
  Icon,
  Action,
  Drop,
  Busy,
  Issue,
  Empty,
  KindIcon,
  CheckBox,
  Tabs,
  Modal,
} from "./ui";
import { itemOptions } from "./Workspace";
import { Settings } from "./Settings";
import { Tasks } from "./Personal";
import Tools from "./Tools";
import {
  Plus,
  Upload,
  Folder,
  FolderPlus,
  FolderOpen,
  ArrowUpRight,
  Copy,
  FileText,
  Library,
  LayoutGrid,
  List as Rows,
  Trash2,
  ArchiveRestore,
  PanelRightOpen,
  Pencil,
  Search,
  MessageSquare,
  Users,
  Image,
  BookOpen,
  Bot,
  Pin,
  Share2,
  RefreshCw,
  Check,
  Lock,
  ChevronRight,
  Download,
  FilePlus2,
  ArrowRight,
  Link2,
  Clock,
  History,
} from "lucide-react";

import {
  useLibrary,
  LibraryFilters,
  CatalogSummary,
  CatalogPages,
  Organize,
  FileDetails,
  favorite,
} from "./LibraryTools";
function LibraryView({
  attach = false,
  project,
}: {
  attach?: boolean;
  project?: Item;
}) {
  const h = useHub(),
    scope = project || (attach ? h.project : undefined),
    writable = !scope || scope.editable,
    lib = useLibrary(scope?.id),
    { q, trash, query, selected, check, change } = lib,
    [grid, display] = useState(false),
    [error, err] = useState("");
  const list = query.data?.items || [];
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<
    UploadProgress & { name: string; index: number; total: number }
  >();
  const [failedUploads, setFailedUploads] = useState<
    { file: File; options?: Obj; error: string }[]
  >([]);
  const inFlight = useRef<XMLHttpRequest | null>(null);
  useEffect(
    () => () => {
      inFlight.current?.abort();
    },
    [],
  );
  async function upload(files: File[]) {
    if (files.some((f) => /\.(csv|tsv)$/i.test(f.name))) {
      h.open("csvImport", {
        files,
        accept: (entries: { file: File; options?: Obj }[]) =>
          run(() => uploadEntries(entries)),
      });
      return;
    }
    await uploadEntries(files.map((file) => ({ file })));
  }
  async function uploadEntries(entries: { file: File; options?: Obj }[]) {
    if (inFlight.current) return;
    err("");
    for (const [index, { file: f, options }] of entries.entries()) {
      const req = new XMLHttpRequest();
      inFlight.current = req;
      const status = { name: f.name, index: index + 1, total: entries.length };
      setUploading({ ...status, progress: 0 });
      setFailedUploads((old) => old.filter((item) => item.file !== f));
      try {
        const form = new FormData();
        form.append("file", f);
        if (options) form.append("options", JSON.stringify(options));
        if (scope) form.append("project", scope.id);
        if (attach) form.append("temporary", String(h.temp));
        form.append("local", String(!!(scope?.local || h.local)));
        const result = await sendFile(req, form, h.user.id, (stage) =>
          setUploading({ ...status, ...stage }),
        );
        if (attach && result.id) h.attach(result);
        if (result.duplicate)
          good(
            t(
              "Identische Datei bereits in deiner Bibliothek",
              "Identical file already in your library",
            ),
          );
      } catch (e) {
        if ((e as Error).name === "AbortError") break;
        setFailedUploads((old) => [
          ...old,
          { file: f, options, error: (e as Error).message },
        ]);
      } finally {
        inFlight.current = null;
        setUploading(undefined);
      }
    }
    await invalidate("items");
  }
  function open(o: Item) {
    if (trash || (attach && !o.actions?.includes("use"))) return;
    if (attach) {
      h.attach(o);
      h.close();
    } else if (!project || h.fresh(project.id) !== false) h.show(o);
  }
  return (
    <div className="stack">
      <div className="formbar" ref={lib.top}>
        <Find
          value={q}
          onChange={(v) => change({ q: v.slice(0, 300) })}
          placeholder={t(
            "Dateien und Tags durchsuchen",
            "Search files and tags",
          )}
        />
        {!attach && (
          <div className="row wrap">
            <Icon
              label={t("Ansicht wechseln", "Switch view")}
              onClick={() => display(!grid)}
            >
              {grid ? <Rows /> : <LayoutGrid />}
            </Icon>
            <Icon
              label={t("Papierkorb", "Trash")}
              className={trash ? "active" : ""}
              onClick={() =>
                change({
                  trash: !trash,
                  filter: "active",
                  folder: "",
                  ext: "",
                  q: "",
                  sort: "updated",
                })
              }
            >
              <Trash2 />
            </Icon>
            {writable && h.can("upload") && (
              <>
                <Icon
                  label={t("Dateien hochladen", "Upload files")}
                  disabled={!!uploading}
                  onClick={() => input.current?.click()}
                >
                  <Upload />
                </Icon>
                <input
                  hidden
                  ref={input}
                  type="file"
                  multiple
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = "";
                    run(() => upload(files));
                  }}
                />
              </>
            )}
            {writable && h.can("office") && (
              <button
                className="primary"
                onClick={() => {
                  if (!project || h.fresh(project.id) !== false)
                    h.open("newFile");
                }}
              >
                <Plus />
                {t("Neu", "New")}
              </button>
            )}
          </div>
        )}
      </div>
      {error && <Issue error={error} />}
      {uploading && (
        <div className="row wrap">
          <FileProgress
            name={
              uploading.index + " / " + uploading.total + " · " + uploading.name
            }
            stage={uploading}
          />
          <button onClick={() => inFlight.current?.abort()}>
            {t("Abbrechen", "Cancel")}
          </button>
        </div>
      )}
      {failedUploads.map((entry, i) => (
        <div key={i} className="row wrap">
          <Issue error={entry.file.name + " · " + entry.error} />
          <ProtectedPreview file={entry.file} error={entry.error} />
          <button
            disabled={!!uploading}
            onClick={() => run(() => uploadEntries([entry]))}
          >
            {t("Erneut versuchen", "Retry")}
          </button>
          <button
            onClick={() =>
              setFailedUploads((old) => old.filter((x) => x !== entry))
            }
          >
            {t("Entfernen", "Remove")}
          </button>
        </div>
      ))}
      <LibraryFilters lib={lib} pick={attach} />
      <CatalogSummary lib={lib} />
      {!attach && selected.length > 0 && <Organize lib={lib} />}
      {query.error ? (
        <Issue error={query.error} retry={query.refetch} />
      ) : !query.data ? (
        <Busy />
      ) : !list.length ? (
        <Empty icon={Library} title={t("Keine Dateien", "No files")}>
          <p>
            {t(
              "Hochgeladene und erstellte Dokumente erscheinen hier.",
              "Uploads and new documents appear here.",
            )}
          </p>
        </Empty>
      ) : (
        <div className={"libraryEntries " + (grid ? "listGrid" : "dataList")}>
          {list.map((o) => (
            <div key={o.id} className="entry">
              {!trash && !attach && o.actions?.includes("edit") && (
                <input
                  type="checkbox"
                  checked={selected.some((f) => f.id === o.id)}
                  aria-label={o.name + " " + t("auswählen", "select")}
                  onChange={(e) => check(o, e.target.checked)}
                />
              )}
              <button
                className={
                  attach && !o.actions?.includes("use")
                    ? "grow restrictedFile"
                    : "grow"
                }
                onClick={() => open(o)}
                disabled={trash || (attach && !o.actions?.includes("use"))}
              >
                <KindIcon ext={o.meta.ext} />
                <div className="entryName">
                  {grid && o.meta.type === "image" && (
                    <img
                      src={url("files/" + o.id + "/preview?rev=" + o.rev)}
                      alt=""
                      style={{ maxWidth: "100%", maxHeight: 130 }}
                    />
                  )}
                  <FileDetails o={o} compact={attach} />
                  {attach && !o.actions?.includes("use") && (
                    <small className="fileRestriction">
                      <Lock aria-hidden size={14} />
                      {t(
                        "Für den Chat nicht freigegeben",
                        "Not shared for use in chat",
                      )}
                    </small>
                  )}
                </div>
              </button>
              {trash ? (
                <Action
                  onRun={async () => {
                    await patch("items/" + o.id, { restore: true });
                    await invalidate("items");
                  }}
                >
                  <ArchiveRestore />
                  {t("Wiederherstellen", "Restore")}
                </Action>
              ) : attach ? (
                o.actions?.includes("use") && (
                  <Icon label={t("Anhängen", "Attach")} onClick={() => open(o)}>
                    <Plus />
                  </Icon>
                )
              ) : (
                <>
                  {!grid && <span className="tag">{readyState(o)}</span>}
                  <Drop
                    align="end"
                    items={[
                      o.actions?.includes("use") &&
                        writable && {
                          icon: MessageSquare,
                          label: t("Im Chat verwenden", "Use in chat"),
                          click: () => {
                            if (!project) h.attach(o);
                            else if (h.fresh(project.id) !== false)
                              requestAnimationFrame(() => h.attach(o));
                          },
                        },
                      o.actions?.includes("download") &&
                        h.can("export") && {
                          icon: Download,
                          label: t("Herunterladen", "Download"),
                          click: () =>
                            save(
                              "files/" + o.id + "/download?rev=" + o.rev,
                              o.name,
                            ),
                        },
                      o.actions?.includes("edit") && favorite(o),
                      o.actions?.includes("edit") && {
                        label: t("Ordner und Tags", "Folder and tags"),
                        icon: Folder,
                        click: () => h.open("folder", { o }),
                      },
                      ...itemOptions(h, o),
                    ]}
                  />
                </>
              )}
            </div>
          ))}
        </div>
      )}
      <CatalogPages lib={lib} />
    </div>
  );
}
export function FilePicker() {
  return <LibraryView attach />;
}
function ProjectDetails({ project: o }: { project: Item }) {
  const h = useHub();
  const [tab, pick] = useState("recent"),
    [start, page] = useState(0);
  const recent = tab === "recent";
  const chats = useData<List>(
    recent
      ? "items?kind=chat&project=" + o.id + "&limit=24&offset=" + start
      : "",
  );
  const files = useData<List>(
    recent ? "items/library/files?project=" + o.id + "&limit=4" : "",
  );
  return (
    <div className="stack projectDetails">
      <Tabs
        tabs={{
          recent: t("Übersicht", "Overview"),
          files: t("Dateien", "Files"),
          ...(h.can("knowledge")
            ? { knowledge: t("Wissen", "Knowledge") }
            : {}),
          ...(h.can("tasks") && !o.meta.archive && o.usable
            ? { tasks: t("Aufgaben", "Tasks") }
            : {}),
        }}
        value={tab}
        change={pick}
      />
      {recent && (
        <>
          {o.meta.instructions && (
            <div className="projectInstructions">{o.meta.instructions}</div>
          )}
          <div className="row wrap">
            {o.editable && h.can("chat") && <StartTeam project={o} />}
            {o.editable && h.can("office") && (
              <button
                onClick={() => {
                  if (h.fresh(o.id) !== false) h.open("newFile");
                }}
              >
                <FilePlus2 />
                {t("Datei erstellen", "Create file")}
              </button>
            )}
          </div>
          {(files.error || chats.error) && (
            <Issue error={files.error || chats.error} />
          )}
          {!!files.data?.count && (
            <div className="stack tight">
              <small>{t("Zuletzt geändert", "Recently modified")}</small>
              {files.data.items.map((f) => (
                <button
                  key={f.id}
                  className="quiet"
                  onClick={() => {
                    if (h.fresh(o.id) !== false) h.show(f);
                  }}
                >
                  <FileText />
                  {f.name} · v{f.rev}
                </button>
              ))}
              {files.data.count > 4 && (
                <button className="quiet" onClick={() => pick("files")}>
                  {t("Alle Dateien", "All files")} ({files.data.count})
                </button>
              )}
            </div>
          )}
          {chats.data && (chats.data.count > 0 || start > 0) && (
            <div className="stack tight">
              <small>
                {t("Gespräche", "Chats")} · {chats.data.count}
              </small>
              {chats.data.items.map((c) => (
                <button
                  key={c.id}
                  className="quiet"
                  onClick={() => h.select(c.id)}
                >
                  {c.meta.team ? <Users /> : <MessageSquare />}
                  {c.name}
                </button>
              ))}
              <div className="row wrap">
                {start > 0 && (
                  <button onClick={() => page(Math.max(0, start - 24))}>
                    {t("Zurück", "Back")}
                  </button>
                )}
                {chats.data.count > start + 24 && (
                  <button onClick={() => page(start + 24)}>
                    {t("Weitere Chats", "More chats")}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
      {tab === "files" && <LibraryView project={o} />}
      {tab === "knowledge" && <OtherResources kind="collection" project={o} />}
      {tab === "tasks" && <ProjectTasks project={o} />}
    </div>
  );
}
function Projects() {
  const h = useHub(),
    [q, set] = useState(""),
    [archive, show] = useState(false),
    [project, select] = useState<string>();
  const [favorites, restrict] = useState(false);
  const rows = h.projects
    .filter(
      (p) =>
        !!p.meta.archive === archive &&
        (!favorites || p.meta.favorite) &&
        [
          p.name,
          p.meta.description,
          p.meta.instructions,
          ...(p.meta.tags || []),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(!!b.meta.pinned) - Number(!!a.meta.pinned) ||
        Number(!!b.meta.favorite) - Number(!!a.meta.favorite) ||
        b.updated - a.updated,
    );
  return (
    <>
      <div className="formbar">
        <Find value={q} onChange={set} />
        <button
          className="quiet"
          aria-pressed={favorites}
          onClick={() => restrict(!favorites)}
        >
          {favorites ? <Check /> : <Pin />}
          {t("Favoriten", "Favorites")}
        </button>
        <button onClick={() => show(!archive)}>
          {archive ? t("Aktive", "Active") : t("Archiv", "Archive")}
        </button>
        <button className="primary" onClick={() => h.open("project")}>
          <FolderPlus />
          {t("Projekt", "Project")}
        </button>
      </div>
      {!rows.length && (
        <Empty icon={FolderOpen} title={t("Keine Projekte", "No projects")}>
          <p>
            {t(
              "Bündle Chats, Dateien und Anweisungen in einem eigenen Arbeitsbereich.",
              "Organize chats, files and instructions together.",
            )}
          </p>
        </Empty>
      )}
      <div className="dataList">
        {rows.map((o) => (
          <section key={o.id}>
            <div className="entry">
              <button
                className="grow"
                aria-expanded={o.id === project}
                onClick={() => select(o.id === project ? undefined : o.id)}
              >
                <Folder />
                <div className="entryName">
                  <strong>{o.name}</strong>
                  <small>
                    {o.local
                      ? t("Nur lokal", "Local only")
                      : o.meta.isolated
                        ? t("Nur Projektwissen", "Project knowledge only")
                        : t("Projektkontext", "Project context")}{" "}
                    · {date(o.updated)}
                  </small>
                </div>
              </button>
              <button onClick={() => h.fresh(o.id)} disabled={!o.editable}>
                <Plus /> Chat
              </button>
              {o.editable && (
                <Icon
                  label={t("Projekt bearbeiten", "Edit project")}
                  onClick={() => h.open("project", { o })}
                >
                  <Pencil />
                </Icon>
              )}
              <Drop
                align="end"
                items={[
                  o.editable && favorite(o),
                  {
                    label: t("Als Vorlage verwenden", "Use as template"),
                    icon: Copy,
                    click: () =>
                      h.open("project", {
                        fromTemplate: true,
                        o: {
                          name: o.name + " (2)",
                          local: o.local,
                          meta: {
                            instructions: o.meta.instructions || "",
                            isolated: !!o.meta.isolated,
                            knowledge: !!o.meta.knowledge,
                            description: o.meta.description || "",
                            ...(h.catalog.models.some(
                              (m) => m.id === o.meta.model,
                            )
                              ? { model: o.meta.model }
                              : {}),
                            ...(Array.isArray(o.meta.tools)
                              ? { tools: [] }
                              : {}),
                          },
                        },
                      }),
                  },
                  ...itemOptions(h, o),
                ]}
              />
            </div>
            {project === o.id && <ProjectDetails project={o} />}
          </section>
        ))}
      </div>
    </>
  );
}
import Knowledge from "./Knowledge";
const AssistantRegistry = lazy(() =>
  import("./Assistants").then((m) => ({ default: m.Registry })),
);
export function Resources({ kind }: { kind: string }) {
  if (kind === "assistant" || kind === "template")
    return <AssistantRegistry kind={kind} />;
  return <OtherResources kind={kind} />;
}
function OtherResources({ kind, project }: { kind: string; project?: Item }) {
  const h = useHub(),
    [q, search] = useState(""),
    query = useData<List>(
      "items?kind=" + kind + (project ? "&project=" + project.id : ""),
    );
  const [testing, show] = useState<Item>(),
    labels: Obj = {
      collection: t("Wissenssammlung", "Knowledge collection"),
      assistant: t("Assistent", "Assistant"),
      template: t("Vorlage", "Template"),
      snapshot: t("Momentaufnahme", "Snapshot"),
    };
  const rows = query.data?.items.filter(
    (o) => o.name.toLowerCase().includes(q.toLowerCase()) && !o.meta.archive,
  );
  function use(o: Item) {
    if (kind === "snapshot") {
      h.select(o.id);
      return;
    }
    if (kind === "collection") {
      if (o.project && o.project !== h.project?.id) {
        if (h.fresh(o.project) === false) return;
      } else if (h.project && !o.project) {
        if (h.fresh() === false) return;
      } else h.go("chat");
      h.setCollection(o);
    }
  }
  return (
    <div className="stack">
      <div className="formbar">
        <Find value={q} onChange={search} />
        {kind !== "snapshot" && (!project || project.editable) && (
          <button
            className="primary"
            onClick={() => h.open(kind, { project: project?.id })}
          >
            <Plus />
            {labels[kind]}
          </button>
        )}
      </div>
      {query.error ? (
        <Issue error={query.error} />
      ) : !rows ? (
        <Busy />
      ) : !rows.length ? (
        <Empty
          icon={kind === "assistant" ? Bot : BookOpen}
          title={t(
            "Hier ist noch nichts gespeichert",
            "Nothing saved here yet",
          )}
        />
      ) : (
        <div className="dataList">
          {rows.map((o) => (
            <div className="entry" key={o.id}>
              <button onClick={() => use(o)} className="grow">
                <div className="entryName">
                  <strong>{o.name}</strong>
                  <small>
                    {o.meta.description ||
                      o.meta.text?.slice(0, 120) ||
                      labels[kind]}{" "}
                    · v{o.rev}
                  </small>
                </div>
              </button>
              {kind === "collection" && (
                <Icon
                  label={t("Testabfrage", "Test query")}
                  onClick={() => show(o)}
                >
                  <Search />
                </Icon>
              )}
              {kind !== "snapshot" && o.actions.includes("edit") && (
                <Icon
                  label={t("Bearbeiten", "Edit")}
                  onClick={() => h.open(kind, { o })}
                >
                  <Pencil />
                </Icon>
              )}
              <Drop
                align="end"
                items={[
                  kind !== "snapshot" && {
                    label: t("Kopie anlegen", "Duplicate"),
                    icon: Copy,
                    click: () =>
                      h.open(kind, {
                        o: { ...o, id: null, name: o.name + " (2)" },
                      }),
                  },
                  kind !== "snapshot" && {
                    label: t("Versionen", "Versions"),
                    icon: History,
                    click: () => h.open("versions", { o }),
                  },
                  kind === "snapshot" && {
                    label: t("Öffnen", "Open"),
                    click: () => use(o),
                  },
                  ...itemOptions(h, o).filter(
                    (x) =>
                      x &&
                      (kind !== "snapshot" || x.danger || x.icon === Share2),
                  ),
                ]}
              />
            </div>
          ))}
        </div>
      )}
      {testing && (
        <Modal title={testing.name} close={() => show(undefined)} size="medium">
          <Knowledge o={testing} />
        </Modal>
      )}
    </div>
  );
}
import Media from "./Media";
const BrowserSpace = lazy(() => import("./BrowserSpace"));
function Explore() {
  const h = useHub(),
    [tab, show] = useState("assistant");
  const tabs: Record<string, string> = {
    assistant: t("Assistenten", "Assistants"),
    template: t("Vorlagen", "Templates"),
    snapshot: t("Freigaben", "Shared"),
  };
  if (h.can("knowledge")) tabs.collection = t("Wissen", "Knowledge");
  if (h.can("tools")) tabs.tools = t("Werkzeuge", "Tools");
  if (h.can("web") && h.can("research")) tabs.browser = "Browser";
  if (h.can("media")) tabs.media = t("Medien", "Media");
  return (
    <Page
      title={t("Entdecken", "Explore")}
      tabs={tabs}
      value={tab}
      change={show}
    >
      {tab === "tools" ? (
        <Tools />
      ) : tab === "browser" ? (
        <Suspense fallback={<Busy />}>
          <BrowserSpace />
        </Suspense>
      ) : tab === "media" ? (
        <Media />
      ) : (
        <Resources key={tab} kind={tab} />
      )}
    </Page>
  );
}
export default function Pages({ page }: { page: string }) {
  if (page === "settings") return <Settings />;
  if (page === "explore") return <Explore />;
  const title =
    page === "projects"
      ? t("Projekte", "Projects")
      : page === "library"
        ? t("Bibliothek", "Library")
        : t("Aufgaben", "Tasks");
  return (
    <Page title={title}>
      {page === "projects" ? (
        <Projects />
      ) : page === "library" ? (
        <LibraryView />
      ) : (
        <Tasks />
      )}
    </Page>
  );
}

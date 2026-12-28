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
import { Page } from "./Page";
import { StartTeam } from "./TeamStart";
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

function LibraryView({
  kind = "file",
  attach = false,
  media = false,
}: {
  kind?: string;
  attach?: boolean;
  media?: boolean;
}) {
  const h = useHub(),
    [q, search] = useState(""),
    [trash, show] = useState(false),
    [grid, display] = useState(media),
    [selected, select] = useState<string[]>([]),
    [folder, move] = useState(""),
    [error, err] = useState(""),
    [limit, more] = useState(100);
  const query = useData<List>(
    "items?kind=" + kind + "&limit=" + limit + "&trash=" + trash,
  );
  const all = query.data?.items || [],
    folders = Array.from(
      new Set(all.map((i) => i.meta.folder).filter(Boolean)),
    );
  const list = all
    .filter(
      (o) =>
        !o.meta.archive &&
        (!media || ["image", "video", "audio"].includes(o.meta.type)) &&
        (!folder || o.meta.folder === folder) &&
        [o.name, o.meta.folder, ...(o.meta.tags || [])]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
    )
    .sort((a, b) => Number(!!b.meta.pinned) - Number(!!a.meta.pinned));
  const input = useRef<HTMLInputElement>(null);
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
    err("");
    for (const { file: f, options } of entries) {
      try {
        const form = new FormData();
        form.append("file", f);
        if (options) form.append("options", JSON.stringify(options));
        if (attach && h.project) form.append("project", h.project.id);
        if (attach) form.append("temporary", String(h.temp));
        form.append("local", String(h.local));
        const result = await post("files", form);
        if (attach && result.id) h.attach(result);
        if (result.duplicate)
          good(
            t(
              "Identische Datei bereits in deiner Bibliothek",
              "Identical file already in your library",
            ),
          );
      } catch (e) {
        err(f.name + " · " + (e as Error).message);
      }
    }
    await invalidate("items");
  }
  function check(id: string, v: boolean) {
    select(v ? [...selected, id] : selected.filter((x) => x !== id));
  }
  async function bulk() {
    const dest = prompt(
      t("Zielordner eingeben", "Enter destination folder"),
      folder,
    );
    if (dest === null) return;
    for (const key of selected)
      await patch("items/" + key, { meta: { folder: dest.trim() } });
    select([]);
    move(dest.trim());
    await invalidate("items");
  }
  function open(o: Item) {
    if (trash) return;
    if (attach) {
      h.attach(o);
      h.close();
    } else h.show(o);
  }
  return (
    <div className="stack">
      <div className="formbar">
        <Find
          value={q}
          onChange={search}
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
              onClick={() => {
                show(!trash);
                select([]);
                move("");
              }}
            >
              <Trash2 />
            </Icon>
            {h.can("upload") && (
              <>
                <Icon
                  label={t("Dateien hochladen", "Upload files")}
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
            {h.can("office") && (
              <button className="primary" onClick={() => h.open("newFile")}>
                <Plus />
                {t("Neu", "New")}
              </button>
            )}
          </div>
        )}
      </div>
      {error && <Issue error={error} />}
      {folders.length > 0 && (
        <div className="row wrap">
          <button
            className={"quiet " + (!folder ? "active" : "")}
            onClick={() => move("")}
          >
            {t("Alle", "All")}
          </button>
          {folders.map((s) => (
            <button
              key={s}
              className={"quiet " + (folder === s ? "active" : "")}
              onClick={() => move(s)}
            >
              <Folder />
              {s}
            </button>
          ))}
        </div>
      )}
      {!attach && (
        <div className="formbar caption">
          <span>
            {trash
              ? t("Papierkorb", "Trash")
              : list.length + " " + t("Dateien", "files")}{" "}
            · {size(list.reduce((n, x) => n + x.meta.size, 0))}
          </span>
          {selected.length > 0 && (
            <div className="row wrap">
              <b>{selected.length}</b>
              <Action onRun={bulk}>
                <Folder />
                {t("Ablegen", "Organize")}
              </Action>
              <button onClick={() => h.open("collection", { ids: selected })}>
                {t("Sammlung erstellen", "Create collection")}
              </button>
            </div>
          )}
        </div>
      )}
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
        <div className={grid ? "listGrid" : "dataList"}>
          {list.map((o) => (
            <div key={o.id} className="entry">
              {!trash && !attach && o.actions?.includes("edit") && (
                <input
                  type="checkbox"
                  checked={selected.includes(o.id)}
                  aria-label={o.name + " " + t("auswählen", "select")}
                  onChange={(e) => check(o.id, e.target.checked)}
                />
              )}
              <button className="grow" onClick={() => open(o)} disabled={trash}>
                <KindIcon ext={o.meta.ext} />
                <div className="entryName">
                  {grid && o.meta.type === "image" && (
                    <img
                      src={url("files/" + o.id + "/preview?rev=" + o.rev)}
                      alt=""
                      style={{ maxWidth: "100%", maxHeight: 130 }}
                    />
                  )}
                  <strong>{o.name}</strong>
                  <small>
                    v{o.rev} · {size(o.meta.size)} · {date(o.updated)}
                  </small>
                  <small>
                    {o.ownerName || ""}{" "}
                    {o.local ? " · " + t("Nur lokal", "Local only") : ""}{" "}
                    {o.meta.folder} {o.meta.tags?.join(", ")}
                  </small>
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
                <Icon label={t("Anhängen", "Attach")} onClick={() => open(o)}>
                  <Plus />
                </Icon>
              ) : (
                <>
                  {!grid && (
                    <span className="tag">
                      {o.meta.searchable
                        ? t("Durchsuchbar", "Searchable")
                        : t("Vorschau", "Preview")}
                    </span>
                  )}
                  <Drop
                    align="end"
                    items={[
                      {
                        icon: MessageSquare,
                        label: t("Im Chat verwenden", "Use in chat"),
                        click: () => h.attach(o),
                      },
                      o.actions?.includes("download") && {
                        icon: Download,
                        label: t("Herunterladen", "Download"),
                        click: () =>
                          save(
                            "files/" + o.id + "/download?rev=" + o.rev,
                            o.name,
                          ),
                      },
                      {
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
      {query.data && query.data.count > limit && (
        <button onClick={() => more(limit + 100)}>
          {t("Weitere laden", "Load more")}
        </button>
      )}
    </div>
  );
}
export function FilePicker() {
  return <LibraryView attach />;
}
function Projects() {
  const h = useHub(),
    [q, set] = useState(""),
    [archive, show] = useState(false),
    [project, select] = useState<string>();
  const rows = h.projects.filter(
    (p) =>
      !!p.meta.archive === archive &&
      p.name.toLowerCase().includes(q.toLowerCase()),
  );
  const files = useData<List>(
      project ? "items?kind=file&project=" + project : "",
    ),
    chats = useData<List>(project ? "items?kind=chat&project=" + project : "");
  return (
    <>
      <div className="formbar">
        <Find value={q} onChange={set} />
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
                onClick={() => select(o.id === project ? undefined : o.id)}
              >
                <Folder />
                <div className="entryName">
                  <strong>{o.name}</strong>
                  <small>
                    {o.local
                      ? t("Nur lokal", "Local only")
                      : t("Projektkontext", "Project context")}{" "}
                    · {date(o.updated)}
                  </small>
                </div>
              </button>
              <button onClick={() => h.fresh(o.id)} disabled={!o.editable}>
                <Plus /> Chat
              </button>
              <Icon
                label={t("Projekt bearbeiten", "Edit project")}
                onClick={() => h.open("project", { o })}
              >
                <Pencil />
              </Icon>
              <Drop align="end" items={itemOptions(h, o)} />
            </div>
            {project === o.id && (
              <div className="stack tight block">
                <p>{o.meta.instructions}</p>
                {o.editable && h.can("chat") && <StartTeam project={o} />}
                {chats.data?.items.map((c) => (
                  <button
                    key={c.id}
                    className="quiet"
                    onClick={() => h.select(c.id)}
                  >
                    {c.meta.team ? <Users /> : <MessageSquare />}
                    {c.name}
                  </button>
                ))}
                {files.data?.items.map((f) => (
                  <button
                    key={f.id}
                    className="quiet"
                    onClick={() => {
                      h.fresh(o.id);
                      h.show(f);
                    }}
                  >
                    <FileText />
                    {f.name} · v{f.rev}
                  </button>
                ))}
                <button
                  onClick={() => {
                    h.fresh(o.id);
                    setTimeout(() => h.open("newFile"), 5);
                  }}
                >
                  <FilePlus2 />
                  {t("Datei erstellen", "Create file")}
                </button>
              </div>
            )}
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
function OtherResources({ kind }: { kind: string }) {
  const h = useHub(),
    [q, search] = useState(""),
    query = useData<List>("items?kind=" + kind);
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
      h.go("chat");
      h.setCollection(o);
    }
  }
  return (
    <div className="stack">
      <div className="formbar">
        <Find value={q} onChange={search} />
        {kind !== "snapshot" && (
          <button className="primary" onClick={() => h.open(kind)}>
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

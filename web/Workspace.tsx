import { useEffect, useState, useRef, useMemo, lazy, Suspense } from "react";
import {
  PanelLeft,
  SquarePen,
  Search,
  Library,
  Folder,
  FolderPlus,
  CalendarCheck,
  Compass,
  Settings2,
  LogOut,
  Shield,
  UserRound,
  Users,
  Pin,
  PinOff,
  Archive,
  Share2,
  Pencil,
  Trash2,
  Copy,
  ArrowRightLeft,
  Download,
  Bell,
  Keyboard,
  ChevronDown,
  X,
  ArchiveRestore,
  FileText,
} from "lucide-react";
import { Context, useHub } from "./state";
import {
  useData,
  patch,
  post,
  invalidate,
  run,
  t,
  good,
  cache,
  type Item,
  type Chat,
  type Msg,
  type Catalog,
  type List,
  type Ref,
  type Obj,
  type User,
  type Boot,
} from "./api";
import { Drop, Icon, Brand, Busy, Issue, type Option } from "./ui";
import { ChatView } from "./ChatView";
import { outputFiles } from "./GeneratedFile";
const Dialogs = lazy(() =>
  import("./Dialogs").then((m) => ({ default: m.Dialogs })),
);
import "./workspace.css";
const Admin = lazy(() => import("./Admin"));
const Pages = lazy(() => import("./Pages"));
const TeamChat = lazy(() => import("./TeamChat"));
const Documents = lazy(() => import("./Documents"));
const LiveOffice = lazy(() => import("./LiveOffice"));
export function itemOptions(
  h: ReturnType<typeof useHub>,
  o: Item,
): (Option | false)[] {
  const chat = o.kind === "chat";
  const update = async (meta: Obj) => {
    await patch("items/" + o.id, { meta });
    await invalidate("items", "chats");
  };
  const mine = o.owner === h.user.id,
    editable =
      (mine || o.actions?.includes("edit")) &&
      o.kind !== "snapshot" &&
      !o.expires;
  const helper = (kind: string) =>
    h.open("helper", {
      body: {
        kind,
        source: o.id,
        leaf: h.cid === o.id ? h.leaf : undefined,
        local: h.local,
      },
    });
  return [
    !!editable && {
      label: t("Umbenennen", "Rename"),
      icon: Pencil,
      click: () => h.open("rename", { o }),
    },
    chat &&
      !o.meta.team &&
      !!editable &&
      !!h.catalog.services.title && {
        label: t("Titel vorschlagen", "Suggest title"),
        icon: Pencil,
        click: () => helper("title"),
      },
    chat &&
      !o.meta.team &&
      !!h.catalog.services.summary &&
      !!(mine || o.actions?.includes("use")) && {
        label: t("Zusammenfassen", "Summarize"),
        icon: FileText,
        click: () => helper("summary"),
      },
    !!editable && {
      label: o.meta.pinned ? t("Lösen", "Unpin") : t("Anheften", "Pin"),
      icon: o.meta.pinned ? PinOff : Pin,
      click: () => update({ pinned: !o.meta.pinned }),
    },
    chat &&
      !!editable && {
        label: t("Abschnitt ändern", "Change section"),
        icon: Folder,
        click: () => h.open("section", { o }),
      },
    chat &&
      mine &&
      !o.project && {
        label: o.meta.exclude
          ? t("Verlaufssuche erlauben", "Allow personal recall")
          : t("Aus Verlaufssuche ausschließen", "Exclude from recall"),
        icon: Search,
        click: () => update({ exclude: !o.meta.exclude }),
      },
    (chat || o.kind === "file") &&
      !o.meta.team &&
      mine && {
        label: t("Verschieben", "Move"),
        icon: ArrowRightLeft,
        click: () => h.open("move", { o }),
      },
    chat && {
      label: t("Duplizieren", "Duplicate"),
      icon: Copy,
      click: async () => {
        const r = await post("chats/" + o.id + "/copy", {
          leaf: h.cid === o.id ? h.leaf : undefined,
        });
        await invalidate("items");
        h.select(r.id);
      },
    },
    mine &&
      !o.meta.team &&
      h.can("share") && {
        label: t("Teilen", "Share"),
        icon: Share2,
        click: () => h.open("share", { o }),
      },
    !!editable && {
      label: o.meta.archive
        ? t("Aus Archiv holen", "Unarchive")
        : t("Archivieren", "Archive"),
      icon: o.meta.archive ? ArchiveRestore : Archive,
      click: () => update({ archive: !o.meta.archive }),
    },
    chat &&
      h.can("export") && {
        label: t("Exportieren", "Export"),
        icon: Download,
        click: () => h.open("export", { o }),
      },
    mine &&
      h.can("delete") && {
        label: t("Löschen", "Delete"),
        icon: Trash2,
        danger: true,
        click: () => h.open("remove", { o }),
      },
  ];
}
function Side({ more, canLoad }: { more: () => void; canLoad: boolean }) {
  const h = useHub(),
    { user: u } = h;
  const labels: Record<string, string> = {
    search: t("Suchen", "Search"),
    library: t("Bibliothek", "Library"),
    projects: t("Projekte", "Projects"),
    tasks: t("Aufgaben", "Tasks"),
    explore: t("Entdecken", "Explore"),
  };
  const icons = {
    search: Search,
    library: Library,
    projects: Folder,
    tasks: CalendarCheck,
    explore: Compass,
  };
  const alerts = useData<Obj[]>("notifications", 30000).data || [];
  const unread = alerts.filter((n) => !n.read).length;
  const buckets = new Map<string, Item[]>();
  const start = new Date().setHours(0, 0, 0, 0);
  const pinned = t("Angeheftet", "Pinned");
  for (const ch of h.chats.filter((c) => !c.meta.archive)) {
    const key = ch.meta.pinned
      ? pinned
      : ch.meta.section ||
        (ch.updated >= start
          ? t("Heute", "Today")
          : ch.updated >= start - 86400000
            ? t("Gestern", "Yesterday")
            : ch.updated >= start - 86400000 * 7
              ? t("Letzte 7 Tage", "Last 7 days")
              : t("Älter", "Earlier"));
    const list = buckets.get(key) || [];
    list.push(ch);
    buckets.set(key, list);
  }
  const slim = h.collapsed && !h.mobile;
  return (
    <nav className="sidebar" aria-label={t("Navigation", "Navigation")}>
      <div className="sideHead">
        {!slim && (
          <>
            <Drop
              trigger={
                <button className="wordmark">
                  {h.boot.name}
                  <ChevronDown />
                </button>
              }
              items={[
                {
                  label: t("Einstellungen", "Settings"),
                  icon: Settings2,
                  click: () => h.go("settings"),
                },
                {
                  label: t("Modelle", "Models"),
                  click: () => h.open("models"),
                },
              ]}
            />
            <Icon
              label={t("Suchen", "Search")}
              onClick={() => h.open("search")}
            >
              <Search />
            </Icon>
          </>
        )}
        <Icon
          label={
            slim
              ? t("Navigation öffnen", "Open navigation")
              : t("Navigation schließen", "Close navigation")
          }
          onClick={h.showNav}
        >
          {h.mobile ? <X /> : <PanelLeft />}
        </Icon>
      </div>
      <button
        className={"newChat" + (h.page === "chat" && !h.cid ? " current" : "")}
        aria-keyshortcuts="Control+Shift+O"
        title={t("Neuer Chat", "New chat")}
        aria-label={t("Neuer Chat", "New chat")}
        onClick={() => h.fresh()}
      >
        <SquarePen />
        {!slim && (
          <>
            <span>{t("Neuer Chat", "New chat")}</span>
            <kbd aria-hidden="true" data-key="Ctrl ⇧ O" />
          </>
        )}
      </button>
      <div className="navlinks">
        {(Object.keys(icons) as (keyof typeof icons)[])
          .filter(
            (k) =>
              (slim || k !== "search") && (k !== "tasks" || h.can("tasks")),
          )
          .map((k) => {
            const I = icons[k];
            return (
              <button
                key={k}
                className={h.page === k ? "current" : ""}
                aria-keyshortcuts={k === "search" ? "Control+K" : undefined}
                aria-label={labels[k]}
                title={labels[k]}
                onClick={() => (k === "search" ? h.open("search") : h.go(k))}
              >
                <I />
                {!slim && (
                  <>
                    <span>{labels[k]}</span>
                    {k === "search" && (
                      <kbd aria-hidden="true" data-key="Ctrl K" />
                    )}
                  </>
                )}
              </button>
            );
          })}
      </div>
      <div className="history scroll">
        {!slim && (
          <>
            {h.projects.some((p) => !p.meta.archive) && (
              <>
                <div className="sectionLabel">
                  {t("Projekte", "Projects")}
                  <Icon
                    label={t("Projekt erstellen", "Create project")}
                    onClick={() => h.open("project")}
                  >
                    <FolderPlus />
                  </Icon>
                </div>
                {h.projects
                  .filter((p) => !p.meta.archive)
                  .slice(0, 5)
                  .map((o) => (
                    <div key={o.id} className="histItem">
                      <button onClick={() => h.fresh(o.id)}>
                        <Folder />
                        <span>{o.name}</span>
                      </button>
                      <Drop align="end" items={itemOptions(h, o)} />
                    </div>
                  ))}
              </>
            )}
            {Array.from(buckets.entries())
              .sort(([a], [b]) => (a === pinned ? -1 : b === pinned ? 1 : 0))
              .map(([name, chats]) => (
                <div key={name}>
                  <div className="sectionLabel">{name}</div>
                  {chats.map((o) => (
                    <div
                      className={
                        "histItem " +
                        (o.id === h.cid && h.page === "chat" ? "current" : "")
                      }
                      key={o.id}
                    >
                      <button onClick={() => h.select(o.id)} title={o.name}>
                        {o.meta.pinned && <Pin />}
                        {o.meta.team && (
                          <Users aria-label={t("Gruppenchat", "Group chat")} />
                        )}
                        <span>{o.name}</span>
                      </button>
                      <Drop
                        align="end"
                        label={t("Mehr zu ", "Options for ") + o.name}
                        items={itemOptions(h, o)}
                      />
                    </div>
                  ))}
                </div>
              ))}
            {canLoad && (
              <button className="quiet" onClick={more}>
                {t("Mehr laden", "Show more")}
              </button>
            )}
          </>
        )}
      </div>
      <div className="sideFoot">
        {u.role === "admin" && (
          <button
            className={h.page === "admin" ? "current" : ""}
            title={t("Verwaltung", "Administration")}
            aria-label={t("Verwaltung", "Administration")}
            onClick={() => h.go("admin")}
          >
            <Shield />
            {!slim && t("Verwaltung", "Administration")}
          </button>
        )}
        <div className="row">
          <Drop
            trigger={
              <button
                className="profile"
                aria-label={
                  t("Profil und Einstellungen", "Profile and settings") +
                  " · " +
                  u.name
                }
              >
                <span
                  aria-hidden="true"
                  className="avatar"
                  data-key={u.name
                    .split(" ")
                    .map((w) => w[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase()}
                />
                {!slim && <span className="ellipsis">{u.name}</span>}
              </button>
            }
            items={[
              {
                label: t("Einstellungen", "Settings"),
                icon: Settings2,
                click: () => h.go("settings"),
              },
              {
                label: t("Tastenkürzel", "Shortcuts"),
                icon: Keyboard,
                click: () => h.open("shortcuts"),
              },
              {
                label: t("Abmelden", "Sign out"),
                icon: LogOut,
                click: h.logout,
              },
            ]}
          />
          {!slim && (
            <Icon
              label={t("Benachrichtigungen", "Notifications") + " " + unread}
              onClick={() => h.open("notifications")}
            >
              <Bell />
              {unread > 0 && <b className="unread">{unread}</b>}
            </Icon>
          )}
        </div>
      </div>
    </nav>
  );
}
function useWidth() {
  const [width, set] = useState(innerWidth);
  useEffect(() => {
    const f = () => set(innerWidth);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return width;
}
export function Workspace({
  user,
  boot,
  setup,
  logout,
}: {
  user: User;
  boot: Boot;
  setup: boolean;
  logout: () => void;
}) {
  const lastKey = "chatbob.last." + user.id;
  const last = useMemo(() => {
    const route = location.hash.match(
      /^#chat\/([a-f0-9]{32})(?:\/([a-f0-9]{32}))?$/,
    );
    if (route) return [route[1], route[2]];
    const keys = (sessionStorage.getItem(lastKey) || "").split(".");
    return keys.map((s) => (/^[0-9a-f]{32}$/.test(s) ? s : undefined));
  }, [lastKey]);
  const [page, setPage] = useState(setup ? "admin" : "chat"),
    [dialog, showDialog] = useState<Obj>();
  const [cid, setCid] = useState<string | undefined>(last[0]),
    [leaf, branch] = useState<string | undefined>(last[1]),
    [anchor, mark] = useState<{ id: string }>(),
    [pid, project] = useState<string>(),
    [count, limit] = useState(60);
  const [docs, files] = useState<Ref[]>([]),
    [active, activate] = useState<string>(),
    [docView, setDocView] = useState(false),
    [full, fullscreen] = useState(false);
  const [collapsed, slim] = useState(false),
    [drawer, slide] = useState(false),
    [temp, setTemp] = useState(false),
    [local, setLocal] = useState(false);
  const [models, choose] = useState<string[]>([]),
    [assistant, setAssistant] = useState<Item>(),
    [collection, setCollection] = useState<Item>();
  const [ratio, setRatio] = useState(
    () => Number(localStorage.getItem("bob.split")) || 64,
  );
  const width = useWidth(),
    mobile = width <= 820,
    compact = width < 960;
  const { data: catalog } = useData<Catalog>("catalog", 30000),
    chats = useData<List>("items?kind=chat&limit=" + count),
    projects = useData<List>("items?kind=project");
  const { data: chat, error } = useData<Chat>(cid ? "chats/" + cid : "", 30000);
  useEffect(() => {
    if (!cid || error || temp || chat?.expires) {
      sessionStorage.removeItem(lastKey);
      if (location.hash.startsWith("#chat/"))
        history.replaceState(null, "", location.pathname + location.search);
    } else if (chat?.id === cid) {
      const tip = leaf || chat.meta.leaf || "";
      sessionStorage.setItem(lastKey, cid + "." + tip);
      if (!location.hash || location.hash.startsWith("#chat/"))
        history.replaceState(null, "", "#chat/" + cid + (tip ? "/" + tip : ""));
    }
  }, [cid, leaf, temp, chat?.id, chat?.expires, error, lastKey]);
  const doc = docs.find((d) => d.id === active);
  const [liveId, setLiveId] = useState<string>();
  const live =
    liveId && leaf === liveId && !error && page === "chat"
      ? chat?.messages.find(
          (m) =>
            m.id === liveId &&
            m.owner === user.id &&
            ["waiting", "running"].includes(m.state),
        )
      : undefined;
  const pane = (!!doc || !!live) && page === "chat",
    collapsedNow = collapsed || (pane && width < 1360 && !mobile);
  const pendingFile = useRef<{
    chat: string;
    answer: string;
    active?: string;
    manual?: boolean;
    format?: string;
  } | null>(null);
  function dismissLive() {
    pendingFile.current = null;
    setLiveId(undefined);
  }
  function closeLive() {
    dismissLive();
    fullscreen(false);
    if (!doc) setDocView(false);
  }
  function watchDraft(m: Msg) {
    if (
      m.owner !== user.id ||
      m.chat !== cid ||
      !["waiting", "running"].includes(m.state)
    )
      return;
    if (liveId !== m.id) {
      branch(m.id);
      pendingFile.current = {
        chat: m.chat,
        answer: m.id,
        active,
        manual: true,
      };
      setLiveId(m.id);
    }
    setDocView(true);
  }
  function readyForProposal(id: string) {
    return window.dispatchEvent(
      new CustomEvent("bob:document-ready", { cancelable: true, detail: id }),
    );
  }
  const layout = useRef<HTMLDivElement>(null);
  const current = projects.data?.items.find(
    (i) => i.id === (chat?.project || pid),
  );
  const close = () => showDialog(undefined);
  const activeList = catalog?.models || [];
  const model = models[0] || "";
  useEffect(() => {
    if (!catalog) return;
    const ok = (m: string) =>
      catalog.models.some(
        (x) =>
          x.id === m &&
          (!(
            local ||
            chat?.local ||
            current?.local ||
            assistant?.local ||
            collection?.local
          ) ||
            !x.external),
      );
    const valid = models.filter(ok);
    const preferred = [
      current?.meta.model,
      user.prefs.model,
      user.defaults.model,
      catalog.models.find((x) => ok(x.id))?.id,
    ].find((m) => m && ok(m));
    if (valid.length !== models.length || (!valid.length && preferred))
      choose(valid.length ? valid : preferred ? [preferred] : []);
  }, [
    catalog,
    local,
    current?.id,
    current?.local,
    chat?.local,
    assistant?.local,
    collection?.local,
    user.prefs.model,
    models,
  ]);
  function go(p: string) {
    if (p !== "chat") dismissLive();
    if (p !== "chat") window.dispatchEvent(new Event("bob:hangup"));
    setPage(p);
    slide(false);
    close();
  }
  function mayClose(fileId?: string) {
    const allowed = window.dispatchEvent(
      new CustomEvent("bob:document-close", {
        cancelable: true,
        detail: fileId || null,
      }),
    );
    return (
      allowed ||
      window.confirm(
        t(
          "Ein Entwurf ist noch nicht gesichert. Änderungen beim Schließen möglicherweise verlieren?",
          "A draft is still unsaved. Close and risk losing those edits?",
        ),
      )
    );
  }
  function reset() {
    dismissLive();
    window.dispatchEvent(new Event("bob:hangup"));
    go("chat");
    branch(undefined);
    mark(undefined);
    files([]);
    activate(undefined);
    setDocView(false);
    fullscreen(false);
    setTemp(false);
    setLocal(false);
    setAssistant(undefined);
    setCollection(undefined);
  }
  function fresh(id?: string) {
    if (!mayClose()) return;
    reset();
    setCid(undefined);
    project(id);
    choose([]);
    window.dispatchEvent(new Event("bob:new"));
  }
  function select(id: string, tip?: string, target?: string) {
    if (id !== cid) {
      if (!mayClose()) return;
      reset();
      choose([]);
    } else go("chat");
    setCid(id);
    project(undefined);
    branch(tip);
    mark(target ? { id: target } : undefined);
    if (target) {
      fullscreen(false);
      setDocView(false);
    }
    void invalidate("chats/" + id);
  }
  function show(file: Ref) {
    dismissLive();
    const prev = docs.find((f) => f.id === file.id);
    if (
      prev &&
      (file.rev !== prev.rev ||
        file.proposal !== prev.proposal ||
        !!file.source !== !!prev.source) &&
      !mayClose(file.id)
    )
      return;
    files((ds) => [...ds.filter((x) => x.id !== file.id), file]);
    activate(file.id);
    setDocView(true);
    go("chat");
  }
  function hide(id?: string) {
    dismissLive();
    if (!mayClose(id || active)) return;
    const rest = docs.filter((f) => f.id !== (id || active));
    files(rest);
    if (!id || id === active) activate(rest.at(-1)?.id);
    if (!rest.length) {
      setDocView(false);
      fullscreen(false);
    }
  }
  // Arm one opening per local send. This also catches replies that finish
  // before the first event-stream subscription without replaying old files.
  useEffect(() => {
    const pending = pendingFile.current;
    if (!pending) return;
    if (
      pending.chat !== cid ||
      pending.answer !== leaf ||
      active !== pending.active ||
      error
    ) {
      closeLive();
      return;
    }
    const answer = chat?.messages.find((m) => m.id === pending.answer);
    if (!answer) return;
    const meta = answer.meta;
    const enabled =
      page === "chat" &&
      answer.owner === user.id &&
      (pending.manual || user.prefs.autoOpen !== false);
    if (["waiting", "running"].includes(answer.state)) {
      if (
        liveId ||
        !enabled ||
        drawer ||
        dialog ||
        (!meta.generate && !meta.liveTarget)
      )
        return;
      if (doc && !readyForProposal(doc.id)) return;
      setLiveId(answer.id);
      setDocView(true);
      return;
    }
    const stayInChat = liveId === answer.id && compact && !docView && !full;
    dismissLive();
    if (!enabled || dialog || drawer || answer.state !== "done") {
      if (liveId && !doc) {
        setDocView(false);
        fullscreen(false);
      }
      return;
    }
    const outputs = outputFiles(answer);
    const file = outputs.find((f) => f.ext === pending.format) ?? outputs[0];
    if (file) {
      show(file);
      if (stayInChat) setDocView(false);
      return;
    }
    const target = meta.context?.find((x: Obj) => x.kind === "file");
    const base = docs.find((f) => f.id === target?.id);
    if (
      target &&
      meta.proposal &&
      !meta.proposalState &&
      (!base || (base.rev === target.rev && !base.proposal && !base.source)) &&
      readyForProposal(target.id)
    ) {
      const generated = chat?.messages.some((m) =>
        outputFiles(m).some((f) => f.id === target.id),
      );
      show({
        ...(base ?? target),
        anchor: target.anchor,
        proposal: meta.proposal,
        gridProposal: generated,
      } as Ref);
      if (stayInChat) setDocView(false);
    } else if (liveId && !doc) {
      fullscreen(false);
      setDocView(false);
    }
  }, [chat, cid, leaf, active, page, drawer, dialog, user, liveId, error]);
  useEffect(() => {
    if (location.hash === "#notifications") {
      history.replaceState(null, "", location.pathname + location.search);
      open("notifications");
    }
  }, []);
  function open(name: string, opts: Obj = {}) {
    slide(false);
    showDialog({ name, ...opts });
  }
  function showNav() {
    if (mobile) slide(!drawer);
    else slim(!collapsed);
  }
  function attach(file: Ref, edit = false) {
    go("chat");
    if (compact) setDocView(false);
    window.dispatchEvent(
      new CustomEvent("bob:attach", { detail: { file, edit } }),
    );
  }
  function insert(text: string) {
    go("chat");
    window.dispatchEvent(new CustomEvent("bob:insert", { detail: text }));
  }
  const h = {
    user,
    boot,
    catalog: catalog || { models: [], services: {} },
    can: (k: string) => user.rights.includes(k),
    page,
    go,
    liveId: !compact || docView || full ? live?.id : undefined,
    watchDraft,
    started: (id: string, tip: string) => {
      pendingFile.current = { chat: id, answer: tip, active };
      setCid(id);
      branch(tip);
      mark(undefined);
      void invalidate("items", "chats/" + id);
    },
    chats: chats.data?.items || [],
    projects: projects.data?.items || [],
    project: current,
    chat,
    cid,
    leaf,
    anchor,
    select,
    fresh,
    branch,
    model,
    models,
    choose,
    dialog,
    open,
    close,
    logout,
    docs,
    doc,
    show,
    hide,
    attach,
    insert,
    assistant,
    setAssistant,
    collection,
    setCollection,
    temp: !!chat?.expires || (!chat && temp),
    setTemp: (value: boolean) => {
      if (!mayClose()) return;
      reset();
      project(undefined);
      setCid(undefined);
      setTemp(value);
      window.dispatchEvent(new Event("bob:new"));
    },
    local:
      !!chat?.local ||
      !!current?.local ||
      !!assistant?.local ||
      !!collection?.local ||
      local,
    setLocal,
    showNav,
    collapsed: collapsedNow,
    mobile,
    docView,
    setDocView,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        slide(false);
        if (!dialog) fullscreen(false);
      }
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          open("search");
        }
        if (e.shiftKey && e.key.toLowerCase() === "o") {
          e.preventDefault();
          fresh();
        }
        if (e.key === "/") {
          e.preventDefault();
          open("shortcuts");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const available = width - (collapsedNow ? 60 : 260);
  const maxRatio = Math.min(72, Math.floor(100 - 38600 / available));
  const minRatio = Math.max(36, Math.ceil(45900 / available));
  const portion = Math.max(minRatio, Math.min(maxRatio, ratio));
  function split(v: number) {
    const r = Math.max(minRatio, Math.min(maxRatio, v));
    setRatio(r);
    localStorage.setItem("bob.split", String(r));
  }
  const dual = pane && !compact && !full;
  return (
    <Context.Provider value={h}>
      <div
        className={
          "shell " +
          (collapsedNow ? "slim " : "") +
          (drawer ? "drawer " : "") +
          (pane ? "document " : "") +
          (full && pane ? "full " : "")
        }
      >
        {drawer && mobile && (
          <button
            className="scrim"
            onClick={() => slide(false)}
            aria-label={t("Schließen", "Close")}
          />
        )}
        {(!mobile || drawer) && !(full && pane) && (
          <Side
            more={() => limit(count + 60)}
            canLoad={(chats.data?.count || 0) > count}
          />
        )}
        <div className="main" ref={layout} inert={mobile && drawer}>
          {pane && compact && !full && (
            <div className="switch">
              <button aria-pressed={!docView} onClick={() => setDocView(false)}>
                Chat
              </button>
              <button aria-pressed={docView} onClick={() => setDocView(true)}>
                <FileText />
                {t("Datei", "File")}
              </button>
            </div>
          )}
          <div className="split">
            <div
              className="chatPane"
              hidden={
                page !== "chat" || (pane && (full || (compact && docView)))
              }
            >
              {error ? (
                <div className="stack pad">
                  <Issue error={error} />
                  <button onClick={() => fresh()}>
                    {t("Neuer Chat", "New chat")}
                  </button>
                </div>
              ) : chat?.meta.team && chat.id === cid ? (
                <Suspense fallback={<Busy />}>
                  <TeamChat
                    key={chat.id}
                    room={chat}
                    visible={
                      page === "chat" &&
                      !(mobile && drawer) &&
                      !(pane && (full || (compact && docView)))
                    }
                  />
                </Suspense>
              ) : (
                <ChatView />
              )}
            </div>
            {dual && (
              <div
                className="divider"
                tabIndex={0}
                role="separator"
                aria-label={t("Aufteilung", "Split view")}
                aria-orientation="vertical"
                aria-valuenow={Math.round(portion)}
                aria-valuemin={minRatio}
                aria-valuemax={maxRatio}
                onDoubleClick={() => split(64)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") split(portion - 2);
                  if (e.key === "ArrowLeft") split(portion + 2);
                  if (e.key === "Home") split(64);
                }}
                onPointerDown={(e) =>
                  e.currentTarget.setPointerCapture(e.pointerId)
                }
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const rect = layout.current!.getBoundingClientRect();
                  split(((rect.right - e.clientX) / rect.width) * 100);
                }}
              />
            )}
            {(docs.length > 0 || live) && (
              <div
                className={"docPane" + (live ? " showingLive" : "")}
                style={{ width: dual ? portion + "%" : "100%" }}
                hidden={!pane || (compact && !docView && !full)}
              >
                {docs.length > 0 && (
                  <div hidden={!!live} style={{ height: "100%" }}>
                    <Suspense fallback={<Busy />}>
                      <Documents full={full} toggle={() => fullscreen(!full)} />
                    </Suspense>
                  </div>
                )}
                {live && (
                  <Suspense fallback={<Busy />}>
                    <LiveOffice
                      message={live}
                      key={live.id}
                      full={full}
                      toggle={() => fullscreen(!full)}
                      close={closeLive}
                      onFormat={(ext) => {
                        if (pendingFile.current?.answer === live.id)
                          pendingFile.current.format = ext;
                      }}
                      onStop={() =>
                        run(async () => {
                          await post("messages/" + live.id + "/stop");
                          await invalidate("chats");
                        })
                      }
                    />
                  </Suspense>
                )}
              </div>
            )}
            <Suspense fallback={<Busy />}>
              {page === "admin" ? (
                <Admin setup={setup} />
              ) : page !== "chat" ? (
                <Pages page={page} />
              ) : null}
            </Suspense>
          </div>
        </div>
        {dialog && (
          <Suspense fallback={<Busy />}>
            <Dialogs key={dialog.name} />
          </Suspense>
        )}
      </div>
    </Context.Provider>
  );
}

import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  useMemo,
  lazy,
  Suspense,
} from "react";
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
import ChatHistory, { ProjectShortcut, useWorkspaceIndex } from "./ChatHistory";
import {
  ApiError,
  useData,
  patch,
  post,
  invalidate,
  run,
  t,
  good,
  cache,
  type Item,
  useChat,
  type Msg,
  type Catalog,
  type Ref,
  type Obj,
  type User,
  type Boot,
} from "./api";
import {
  Drop,
  Icon,
  Brand,
  Busy,
  Issue,
  ModalOpener,
  focusTrigger,
  hasOpenDialog,
  type Option,
} from "./ui";
import {
  WorkspaceStatus,
  useNavigationFocus,
  useNavigationMotion,
  navigationTrigger,
} from "./WorkspaceAccess";
import { ChatView } from "./ChatView";
import { adjacentTab, openTab } from "./PanelControls";
import { panelSplit, savedSplit, storeSplit } from "./panelSplit";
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
function Side({
  index,
  closing,
}: {
  index: ReturnType<typeof useWorkspaceIndex>;
  closing: boolean;
}) {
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
  const unread =
    useData<{ unread: number }>("notifications/count?owner=" + h.user.id, 30000)
      .data?.unread || 0;
  const slim = h.collapsed && !h.mobile;
  const mainTarget = () => document.querySelector<HTMLElement>(".main");
  return (
    <nav
      className="sidebar"
      aria-label={t("Navigation", "Navigation")}
      inert={closing}
      aria-hidden={closing || undefined}
    >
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
                  focusAfter: mainTarget,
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
          className="navToggle"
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
        aria-keyshortcuts="Control+Shift+O Meta+Shift+O"
        aria-current={h.page === "chat" && !h.cid ? "page" : undefined}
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
                aria-keyshortcuts={
                  k === "search" ? "Control+K Meta+K" : undefined
                }
                aria-current={h.page === k ? "page" : undefined}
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
                    <ProjectShortcut
                      key={o.id}
                      item={o}
                      options={(item) => itemOptions(h, item)}
                    />
                  ))}
              </>
            )}
            <ChatHistory
              index={index}
              options={(item) => itemOptions(h, item)}
            />
          </>
        )}
      </div>
      <div className="sideFoot">
        {u.role === "admin" && (
          <button
            className={h.page === "admin" ? "current" : ""}
            aria-current={h.page === "admin" ? "page" : undefined}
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
                focusAfter: mainTarget,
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
    [pid, project] = useState<string>();
  const [docs, files] = useState<Ref[]>([]),
    [active, activate] = useState<string>(),
    [docView, setDocView] = useState(false),
    [full, fullscreen] = useState(false);
  const [collapsed, slim] = useState(false),
    [expandedPaneNav, expandPaneNav] = useState(false),
    [drawer, slide] = useState(false),
    [temp, setTemp] = useState(false),
    [local, setLocal] = useState(false);
  const [models, choose] = useState<string[]>([]),
    [assistant, setAssistant] = useState<Item>(),
    [collection, setCollection] = useState<Item>();
  const [ratio, setRatio] = useState(savedSplit);
  const fileTriggers = useRef(new Map<string, WeakRef<HTMLElement>>());
  const width = useWidth(),
    mobile = width <= 820;
  const catalogQuery = useData<Catalog>("catalog", 30000),
    catalog = catalogQuery.data,
    chats = useWorkspaceIndex("chat", user.id),
    projects = useWorkspaceIndex("project", user.id);
  const { data: chat, error, refetch, errorUpdatedAt, isPaused } = useChat(cid);
  // A retry without cached data clears the query error until the reply arrives.
  // Keep the same buttons mounted so focus and keyboard actions survive the wait.
  const retryMessage =
    cid && !chat && !error && errorUpdatedAt > 0
      ? isPaused
        ? t(
            "Erneuter Abruf wartet auf die Verbindung.",
            "Waiting for a connection to retry.",
          )
        : t("Erneuter Abruf läuft …", "Retrying…")
      : undefined;
  const teamOffline =
    !!error &&
    chat?.id === cid &&
    !!chat?.meta.team &&
    (!(error instanceof ApiError) ||
      error.status >= 500 ||
      error.status === 408 ||
      error.status === 429);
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
    autoSlim = pane && width < 1360 && !mobile,
    collapsedNow = autoSlim ? !expandedPaneNav : collapsed,
    compact = width < 960 || (pane && !collapsedNow && width < 1160);
  useEffect(() => {
    if (!autoSlim) expandPaneNav(false);
  }, [autoSlim]);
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
  const current = projects.items.find((i) => i.id === (chat?.project || pid));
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
    fileTriggers.current.clear();
    activate(undefined);
    setDocView(false);
    fullscreen(false);
    setTemp(false);
    setLocal(false);
    setAssistant(undefined);
    setCollection(undefined);
  }
  function fresh(id?: string) {
    if (!mayClose()) return false;
    reset();
    setCid(undefined);
    project(id);
    choose([]);
    window.dispatchEvent(new Event("bob:new"));
    return true;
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
    const trigger = document.activeElement;
    if (
      trigger instanceof HTMLElement &&
      trigger.closest(".filetag,.sources,.generatedFile")
    ) {
      fileTriggers.current.set(file.id, new WeakRef(trigger));
      requestAnimationFrame(() => {
        const root = layout.current;
        if (!root || root.inert || hasOpenDialog()) return;
        if (
          document.activeElement !== document.body &&
          document.activeElement !== trigger
        )
          return;
        const target = compact
          ? root.querySelector<HTMLElement>(".switch button[aria-pressed=true]")
          : (document.getElementById("file-panel-" + file.id) ??
            root.querySelector<HTMLElement>(".docPane"));
        if (!target?.closest("[hidden],[inert]"))
          target?.focus({ preventScroll: true });
      });
    }
    files((ds) => openTab(ds, file));
    activate(file.id);
    setDocView(true);
    go("chat");
  }
  function hide(id?: string) {
    dismissLive();
    const closing = id || active;
    if (!closing || !mayClose(closing)) return;
    const rest = docs.filter((f) => f.id !== closing);
    const revision = docs.find((f) => f.id === closing)?.rev;
    const trigger = fileTriggers.current.get(closing)?.deref();
    fileTriggers.current.delete(closing);
    const fromPane = document.activeElement?.closest(".docPane");
    files(rest);
    if (active === closing) activate(adjacentTab(docs, closing)?.id);
    if (!rest.length) {
      setDocView(false);
      fullscreen(false);
    }
    if (fromPane || (trigger && document.activeElement === document.body))
      requestAnimationFrame(() => {
        const root = layout.current;
        if (!root || root.inert || hasOpenDialog()) return;
        if (
          document.activeElement !== document.body &&
          !document.activeElement?.closest(".docPane")
        )
          return;
        const target = rest.length
          ? root.querySelector<HTMLElement>(
              ".docTabs [aria-pressed=true], .docInstance:not([hidden])",
            )
          : trigger?.isConnected && !trigger.closest("[hidden],[inert]")
            ? trigger
            : (root.querySelector<HTMLElement>(
                '.chatPane [data-file-ref="' +
                  CSS.escape(closing) +
                  '"][data-version="' +
                  revision +
                  '"] button',
              ) ?? root.querySelector<HTMLElement>(".composer textarea"));
        target?.focus({ preventScroll: true });
      });
  }
  // Arm one opening per local send. This also catches replies that finish
  // before the first event-stream subscription without replaying old files.
  // Commit the handoff before painting a closed pane or the previous tab.
  useLayoutEffect(() => {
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
  const returnTo = useRef<HTMLElement | null>(null);
  function open(name: string, opts: Obj = {}) {
    if (!dialog)
      returnTo.current = drawer
        ? navigationTrigger(layout.current)
        : focusTrigger();
    slide(false);
    showDialog({ name, ...opts });
  }
  const { leaving, beforeToggle } = useNavigationMotion(
    layout,
    drawer,
    mobile,
    page,
    user.id,
    !!dialog,
    collapsedNow,
  );
  function showNav() {
    beforeToggle();
    if (mobile) slide(!drawer);
    else if (autoSlim) expandPaneNav(!expandedPaneNav);
    else slim(!collapsed);
  }
  function attach(file: Ref, edit = false, prompt?: string) {
    go("chat");
    fullscreen(false);
    if (compact) setDocView(false);
    window.dispatchEvent(
      new CustomEvent("bob:attach", { detail: { file, edit, prompt } }),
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
    catalogReady: catalogQuery.isSuccess && !!catalog,
    catalogError: catalogQuery.isFetching
      ? undefined
      : catalogQuery.error || undefined,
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
    chats: chats.items,
    projects: projects.items,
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
    docView: !!doc && !live && page === "chat" && (!compact || docView || full),
    setDocView,
  };
  useNavigationFocus(layout, drawer, mobile, page, !!dialog, () =>
    slide(false),
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        dialog ||
        hasOpenDialog(true)
      )
        return;
      if (e.key === "Escape") {
        if (drawer) slide(false);
        else if (e.shiftKey && page === "chat" && !full) {
          const field = layout.current?.querySelector<HTMLTextAreaElement>(
            ".chatPane:not([hidden]) .composer textarea",
          );
          if (field && !field.closest("[hidden],[inert]")) {
            e.preventDefault();
            field.focus();
          }
        } else fullscreen(false);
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
        if (e.key === "/" || e.code === "Slash") {
          e.preventDefault();
          open("shortcuts");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const available =
    width - (collapsedNow ? 60 : Math.min(336, Math.max(260, 0.14 * width)));
  const { minRatio, maxRatio, portion, defaultRatio, clamp } = panelSplit(
    available,
    ratio,
  );
  function split(v?: number) {
    const next = v === undefined ? undefined : clamp(v);
    setRatio(next);
    storeSplit(next);
  }
  const dual = pane && !compact && !full;
  return (
    <Context.Provider value={h}>
      <div
        className={
          "shell " +
          (collapsedNow ? "slim " : "") +
          (drawer ? "drawer " : leaving ? "closingDrawer " : "") +
          (pane ? "document " : "") +
          (full && pane ? "full " : "")
        }
      >
        {!mobile && !(full && pane) && (
          <button
            type="button"
            className="skipContent"
            onClick={() => layout.current?.focus()}
          >
            {t("Zum Hauptinhalt", "Skip to content")}
          </button>
        )}
        {(drawer || leaving) && mobile && (
          <button
            className="scrim"
            inert={leaving}
            aria-hidden={leaving || undefined}
            tabIndex={-1}
            onClick={() => slide(false)}
            aria-label={t("Schließen", "Close")}
          />
        )}
        {(!mobile || drawer || leaving) && !(full && pane) && (
          <Side index={chats} closing={leaving} />
        )}
        <div
          className="main"
          role="main"
          aria-label={t("Arbeitsbereich", "Workspace")}
          tabIndex={-1}
          ref={layout}
          inert={mobile && drawer}
        >
          <WorkspaceStatus />
          {pane && compact && !full && (
            <div
              className="switch"
              role="group"
              aria-label={t("Ansicht wechseln", "Switch view")}
            >
              <button
                aria-controls="workspace-chat"
                aria-pressed={!docView}
                onClick={() => setDocView(false)}
              >
                Chat
              </button>
              <button
                aria-controls="workspace-file"
                aria-pressed={docView}
                onClick={() => setDocView(true)}
              >
                <FileText />
                {t("Datei", "File")}
              </button>
            </div>
          )}
          <div className="split">
            <div
              className="chatPane"
              id="workspace-chat"
              hidden={
                page !== "chat" || (pane && (full || (compact && docView)))
              }
            >
              {cid && !chat && !error && !retryMessage && (
                <span role="status" className="srText">
                  {t("Chat wird geladen …", "Loading chat…")}
                </span>
              )}
              {(error && !teamOffline) || retryMessage ? (
                <div className="stack pad chatError scroll">
                  {mobile && (
                    <Icon
                      label={t("Navigation öffnen", "Open navigation")}
                      onClick={showNav}
                    >
                      <PanelLeft />
                    </Icon>
                  )}
                  <h1>{t("Chat nicht verfügbar", "Chat unavailable")}</h1>
                  <Issue
                    error={error}
                    retry={() => void refetch()}
                    pending={retryMessage}
                  />
                  <button onClick={() => fresh()}>
                    {t("Neuer Chat", "New chat")}
                  </button>
                </div>
              ) : chat?.meta.team && chat.id === cid ? (
                <Suspense fallback={<Busy />}>
                  <TeamChat
                    key={chat.id}
                    room={chat}
                    interrupted={teamOffline ? error : undefined}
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
                aria-valuetext={
                  t("Datei ", "File ") + Math.round(portion) + " %"
                }
                aria-valuemin={minRatio}
                aria-valuemax={maxRatio}
                aria-controls="workspace-file"
                title={
                  t(
                    "Aufteilung ändern · Doppelklick oder Pos1 für ",
                    "Resize · Double-click or Home for ",
                  ) +
                  defaultRatio +
                  " %"
                }
                onDoubleClick={() => split()}
                onKeyDown={(e) => {
                  if (
                    !["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)
                  )
                    return;
                  e.preventDefault();
                  const step = e.shiftKey ? 10 : 2;
                  if (e.key === "ArrowRight") split(portion - step);
                  if (e.key === "ArrowLeft") split(portion + step);
                  if (e.key === "Home") split();
                  if (e.key === "End") split(maxRatio);
                }}
                onPointerDown={(e) => {
                  if (e.button === 0 && e.isPrimary)
                    e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const rect = layout.current!.getBoundingClientRect();
                  split(
                    ((rect.right -
                      e.clientX -
                      e.currentTarget.offsetWidth / 2) /
                      rect.width) *
                      100,
                  );
                }}
              />
            )}
            {(docs.length > 0 || live) && (
              <div
                className={"docPane" + (live ? " showingLive" : "")}
                id="workspace-file"
                tabIndex={-1}
                style={{ width: dual ? portion + "%" : "100%" }}
                hidden={!pane || (compact && !docView && !full)}
              >
                {/* Load the editor while the first draft is visible. With no
                    saved tabs this mounts no file and requests no file data. */}
                <div hidden={!!live} style={{ height: "100%" }}>
                  <Suspense fallback={<Busy />}>
                    <Documents full={full} toggle={() => fullscreen(!full)} />
                  </Suspense>
                </div>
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
          <Suspense
            fallback={
              <div className="shade dialogProgress">
                <Busy />
              </div>
            }
          >
            <ModalOpener.Provider value={returnTo.current}>
              <Dialogs key={dialog.name} />
            </ModalOpener.Provider>
          </Suspense>
        )}
      </div>
    </Context.Provider>
  );
}

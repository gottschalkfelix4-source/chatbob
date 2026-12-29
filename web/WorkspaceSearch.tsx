import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Library,
  MessageSquare,
  Folder,
  Search,
  CalendarCheck,
  FileText,
  Images,
  Bot,
  Bookmark,
  Share2,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  RefreshCw,
} from "lucide-react";
import { cache, call, date, invalidate, t, type Chat, type Item } from "./api";
import { useHub, descend, lineage } from "./state";
import { Modal, Issue, Busy, Tabs, Empty, Icon } from "./ui";
import SearchFilters, {
  supportsContent,
  supportsExtension,
  supportsModel,
  type Filters,
} from "./SearchFilters";
import "./workspace-search.css";

const icons = {
  chat: MessageSquare,
  file: FileText,
  project: Folder,
  task: CalendarCheck,
  assistant: Bot,
  collection: Library,
  template: Bookmark,
  snapshot: Share2,
};
interface Hit {
  id: string;
  kind: keyof typeof icons;
  name: string;
  rev: number;
  media: boolean;
  anchor?: string | null;
  role?: "user" | "assistant";
  team?: boolean;
  archived?: boolean;
  projectName?: string;
  preview: [string, string, string];
  updated: number;
  project?: string;
}
interface ResponsePage {
  items: Hit[];
  more: boolean;
}

const key = (r: Hit) =>
  JSON.stringify([r.kind, r.id, r.rev, r.anchor, r.updated]);
function matchText([lead, match, tail]: Hit["preview"]) {
  return (
    <>
      {lead}
      {match && <mark>{match}</mark>}
      {tail}
    </>
  );
}
const pageSize = 25;

export default function SearchDialog() {
  const h = useHub();
  const [query, type] = useState(""),
    [term, find] = useState("");
  const [kind, tab] = useState(""),
    [offset, page] = useState(0);
  const [filters, set] = useState<Filters>({}),
    [expanded, expand] = useState(false);
  const [opening, wait] = useState(false),
    [issue, report] = useState<unknown>();
  const input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const jumpRequest = useRef<AbortController | null>(null);
  const jumpingToMessage = useRef(false);

  const [detail, review] = useState<Hit>();
  useEffect(() => {
    if (detail)
      list.current
        ?.querySelector(".searchExcerpt")
        ?.scrollIntoView({ block: "nearest" });
  }, [detail]);
  const [epoch, refresh] = useState(0);
  const [online, connect] = useState(navigator.onLine);
  const [hidden, hide] = useState(document.hidden);
  const count = Object.values(filters).filter((x) => x === null || !!x).length;
  function resetReading() {
    jumpRequest.current?.abort();
    jumpRequest.current = null;
    wait(false);
    review(undefined);
  }
  function recheck() {
    resetReading();
    refresh((x) => x + 1);
    connect(navigator.onLine);
    hide(document.hidden);
  }
  useEffect(() => {
    document.addEventListener("visibilitychange", recheck);
    for (const ev of ["focus", "pageshow", "online", "offline"])
      window.addEventListener(ev, recheck);
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      for (const ev of ["focus", "pageshow", "online", "offline"])
        window.removeEventListener(ev, recheck);
    };
  }, []);
  useEffect(() => {
    input.current?.focus();
    return () => jumpRequest.current?.abort();
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => find(query), 160);
    return () => clearTimeout(timer);
  }, [query]);
  const zone =
    h.user.prefs.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const body = {
    actor: h.user.id,
    q: term,
    kind,
    zone,
    ...filters,
    offset,
    limit: pageSize,
  };
  const pending = term !== query || hidden || !online;
  const result = useQuery({
    queryKey: ["search", h.user.id, body, epoch],
    queryFn: ({ signal }) => call<ResponsePage>("search", "POST", body, signal),
    enabled: !pending,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 5000,
    networkMode: "always",
  });
  const entries = pending || result.error ? undefined : result.data?.items;

  useEffect(() => {
    // A grant can disappear while a later page is open. Do not retain an
    // orphan page number after the last result on that page was withdrawn.
    if (offset > 0 && entries?.length === 0) page(0);
  }, [entries, offset]);
  useEffect(() => {
    if (detail && !entries?.some((row) => key(row) === key(detail)))
      review(undefined);
  }, [entries, detail]);
  const tabs: Record<string, string> = {
    "": t("Alles", "All"),
    chat: "Chats",
    project: t("Projekte", "Projects"),
    file: t("Dateien", "Files"),
    media: t("Medien", "Media"),
    ...(h.can("tasks") ? { task: t("Aufgaben", "Tasks") } : {}),
    assistant: t("Assistenten", "Assistants"),
    template: t("Vorlagen", "Templates"),
    ...(h.can("knowledge") ? { collection: t("Wissen", "Knowledge") } : {}),
    snapshot: t("Freigaben", "Shared"),
  };
  function resetResult(next = 0) {
    resetReading();
    report(undefined);
    page(next);
    if (list.current) list.current.scrollTop = 0;
  }
  function filter(change: Filters) {
    set({ ...filters, ...change });
    resetResult();
  }
  async function jump(row: Hit, preview = false) {
    if (
      opening ||
      pending ||
      jumpRequest.current ||
      !entries?.some((x) => key(x) === key(row))
    )
      return;
    if (preview && detail && key(row) === key(detail)) {
      review(undefined);
      return;
    }
    const controller = new AbortController();
    jumpRequest.current = controller;
    const { signal } = controller;
    report(undefined);
    wait(true);
    try {
      const target = await call<Hit | null>(
        "search/preview",
        "POST",
        {
          query: body,
          id: row.id,
          kind: row.kind,
          rev: row.rev,
          anchor: row.anchor,
        },
        signal,
      );
      if (signal.aborted) return;
      if (!target || key(target) !== key(row) || target.name !== row.name)
        throw new Error(
          t(
            "Dieser Treffer ist nicht mehr aktuell oder nicht mehr freigegeben. Die Liste wurde aktualisiert.",
            "This result changed or access was revoked. The list has been refreshed.",
          ),
        );
      if (preview) {
        review(target);
        return;
      }
      if (row.kind === "task") {
        cache.setQueryData(["task-focus", h.user.id], { id: row.id });
        void invalidate("tasks");
        h.go("tasks");
      } else if (row.kind === "chat" || row.kind === "snapshot") {
        const path = "chats/" + row.id;
        const chat = await call<Chat>(path, "GET", undefined, signal);
        if (signal.aborted) return;
        const messages = chat.messages;
        if (
          row.anchor &&
          !messages.some((m) => m.id === row.anchor && m.state !== "restricted")
        )
          throw new Error(
            t(
              "Diese Nachricht ist nicht mehr verfügbar.",
              "This message is no longer available.",
            ),
          );
        const leaf =
          (h.cid === row.id && h.leaf) || chat.meta.leaf || messages.at(-1)?.id;
        // A hit in an ancestor must not turn it into the new end of the conversation.
        const tip =
          row.anchor &&
          !chat.meta.team &&
          !lineage(messages, leaf).some((m) => m.id === row.anchor)
            ? descend(messages, row.anchor)
            : leaf;
        cache.setQueryData([path], chat);
        jumpingToMessage.current = !!row.anchor;
        h.select(
          row.id,
          chat.meta.team ? undefined : tip,
          row.anchor || undefined,
        );
      } else {
        const o = await call<Item>("items/" + row.id, "GET", undefined, signal);
        if (signal.aborted) return;
        if (
          o.rev !== row.rev ||
          o.kind !== row.kind ||
          (row.kind === "file" && row.anchor && !o.actions?.includes("use"))
        )
          throw new Error(
            t(
              "Der Eintrag hat sich geändert. Suche erneut.",
              "The item changed. Refresh your search.",
            ),
          );
        if (o.kind === "file")
          h.show({
            id: o.id,
            name: o.name,
            rev: o.rev,
            anchor: row.anchor || undefined,
            source: !!row.anchor,
          });
        else if (o.kind === "project") {
          if (h.fresh(o.id) === false) return;
        } else {
          h.open(o.kind + "Use", { o });
          return;
        }
      }
      h.close();
    } catch (error) {
      if (!signal.aborted) {
        report(error);
        recheck();
      }
    } finally {
      if (jumpRequest.current === controller) {
        jumpRequest.current = null;
        wait(false);
      }
    }
  }
  function keyboard(e: KeyboardEvent) {
    if (
      e.nativeEvent.isComposing ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      !entries?.length
    )
      return;
    const rows = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>(".searchResult") || [],
    );
    const index = rows.indexOf(e.target as HTMLButtonElement);
    if (index < 0 && e.target !== input.current) return;
    if (
      (e.key === "Enter" && (index < 0 || e.shiftKey)) ||
      (e.key === "ArrowRight" && index >= 0)
    ) {
      e.preventDefault();
      void jump(
        entries[Math.max(0, index)],
        e.shiftKey || e.key === "ArrowRight",
      );
    } else if (index >= 0 && e.key === "ArrowLeft") {
      e.preventDefault();
      review(undefined);
    } else if (index >= 0 && (e.key === "Home" || e.key === "End")) {
      e.preventDefault();
      rows[e.key === "Home" ? 0 : rows.length - 1]?.focus();
    } else if (
      index >= 0 &&
      ((e.key === "PageDown" && result.data?.more) ||
        (e.key === "PageUp" && offset > 0))
    ) {
      e.preventDefault();
      resetResult(offset + (e.key === "PageDown" ? pageSize : -pageSize));
      input.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next =
        index < 0 && e.key === "ArrowUp"
          ? rows.length - 1
          : index + (e.key === "ArrowDown" ? 1 : -1);
      (rows[next] || input.current)?.focus();
    }
  }
  return (
    <Modal
      title={t("Arbeitsbereich durchsuchen", "Search workspace")}
      close={h.close}
      size="medium workspaceSearch"
      restoreFocus={() => !jumpingToMessage.current}
    >
      <div className="searchBody" onKeyDown={keyboard}>
        <div className="searchLine">
          <label className="find">
            <Search />
            <input
              ref={input}
              type="search"
              autoFocus
              autoComplete="off"
              maxLength={250}
              aria-label={t(
                "Chats, Dateien und Projekte …",
                "Chats, files and projects…",
              )}
              placeholder={t(
                "Suchen oder „genauen Begriff“ eingeben",
                'Search or enter an "exact phrase"',
              )}
              aria-describedby="searchHelp"
              value={query}
              onChange={(e) => {
                type(e.target.value);
                resetResult();
              }}
            />
          </label>
          <Icon
            label={t("Treffer aktualisieren", "Refresh results")}
            onClick={() => {
              report(undefined);
              recheck();
            }}
          >
            <RefreshCw />
          </Icon>
          <button
            type="button"
            className="searchToggle"
            aria-label={count ? "Filter · " + count : "Filter"}
            data-count={count || undefined}
            aria-expanded={expanded}
            aria-controls="search-filters"
            onClick={() => expand(!expanded)}
          >
            <SlidersHorizontal />{" "}
            <span>Filter{count > 0 && " · " + count}</span>
          </button>
        </div>
        <div id="search-filters" hidden={!expanded}>
          {expanded && !hidden && online && (
            <SearchFilters
              actor={h.user.id}
              epoch={epoch}
              kind={kind}
              value={filters}
              change={filter}
              count={count}
              clear={() => {
                set({});
                resetResult();
              }}
            />
          )}
        </div>
        <Tabs
          tabs={tabs}
          value={kind}
          change={(k) => {
            tab(k);
            filter({
              ...(!supportsModel(k) ? { model: undefined } : {}),
              ...(!supportsExtension(k) ? { ext: undefined } : {}),
              ...(!supportsContent(k) ? { area: undefined } : {}),
              ...(k === "task" ? { archive: false, sharing: "" as const } : {}),
            });
          }}
        />
        <span id="searchHelp" hidden>
          {t(
            "Pfeiltasten für Treffer, Umschalt und Eingabe für die Vorschau, Eingabe zum Öffnen.",
            "Move through results with arrow keys. Shift and Enter shows a preview. Enter opens a result.",
          )}
        </span>
        {issue != null && <Issue error={issue} />}
        <span className="searchAnnounce" role="status" aria-atomic="true">
          {entries &&
            (entries.length
              ? entries.length +
                t(
                  " Treffer auf Seite ",
                  entries.length === 1
                    ? " match on page "
                    : " matches on page ",
                ) +
                (1 + offset / pageSize) +
                (result.data?.more
                  ? t(
                      ". Weitere Treffer verfügbar.",
                      ". More results available.",
                    )
                  : "")
              : t("0 Treffer", "0 matches"))}
        </span>
        <div
          className="searchResults"
          ref={list}
          aria-busy={opening || pending || result.isLoading}
        >
          {!online ? (
            <Issue
              error={t(
                "Offline. Stelle die Verbindung wieder her, um aktuelle Treffer zu sehen.",
                "Offline. Reconnect to see current results.",
              )}
              retry={recheck}
            />
          ) : result.error && !pending ? (
            <Issue error={result.error} retry={() => void result.refetch()} />
          ) : !entries ? (
            <Busy />
          ) : !entries.length ? (
            <Empty icon={Search} title={t("Keine Treffer", "No matches")} />
          ) : (
            entries.map((r, index) => {
              const Glyph = r.media ? Images : icons[r.kind];
              const heading = r.name === r.preview.join("");
              const opened = detail && key(detail) === key(r);
              const summary = matchText(r.preview);
              const title = opened
                ? t("Vorschau schließen", "Close preview")
                : t("Vorschau öffnen", "Preview result");
              const id = "result-preview-" + index;
              return (
                <div
                  key={key(r)}
                  className="searchEntry"
                  data-expanded={!!opened}
                >
                  <button
                    type="button"
                    className="searchResult"
                    onClick={() => void jump(r)}
                    aria-disabled={opening}
                    aria-keyshortcuts="Shift+Enter ArrowRight"
                    aria-expanded={!!opened}
                    aria-controls={opened ? id : undefined}
                  >
                    <Glyph />
                    <span>
                      <span className="searchTitle">
                        {heading ? summary : r.name}
                      </span>
                      {!heading && !opened && (
                        <span className="searchText">{summary}</span>
                      )}
                      <small>
                        {[
                          r.team
                            ? t("Gruppenchat", "Group chat")
                            : tabs[r.media ? "media" : r.kind],
                          r.role === "assistant"
                            ? t("Antwort", "Reply")
                            : r.role === "user"
                              ? t("Nachricht", "Message")
                              : "",
                          r.archived && t("Archiv", "Archive"),
                          r.projectName,
                          r.kind === "file" && "v" + r.rev,
                          r.kind === "file" && r.anchor,
                          date(r.updated),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </button>
                  <Icon
                    className="searchPeek"
                    label={title + " · " + (index + 1)}
                    aria-expanded={!!opened}
                    aria-controls={opened ? id : undefined}
                    aria-disabled={opening}
                    onClick={() => void jump(r, true)}
                  >
                    {opened ? <EyeOff /> : <Eye />}
                  </Icon>
                  {opened && (
                    <section
                      className="searchExcerpt"
                      id={id}
                      aria-label={t("Treffervorschau", "Result preview")}
                    >
                      <p dir="auto">{matchText(detail.preview)}</p>
                      <button
                        type="button"
                        className="link"
                        onClick={() => void jump(r)}
                        disabled={opening}
                      >
                        {r.anchor
                          ? t("Zur Fundstelle", "Go to match")
                          : t("Öffnen", "Open")}
                        <ChevronRight />
                      </button>
                    </section>
                  )}
                </div>
              );
            })
          )}
        </div>
        {(offset > 0 || result.data?.more) && !!entries?.length && (
          <div className="searchPages">
            <Icon
              label={t("Vorherige Treffer", "Previous results")}
              disabled={offset === 0}
              onClick={() => resetResult(Math.max(0, offset - pageSize))}
            >
              <ChevronLeft />
            </Icon>
            <span>
              {t("Seite", "Page")} {1 + offset / pageSize}
            </span>
            <Icon
              label={t("Weitere Treffer", "Next results")}
              disabled={!result.data?.more}
              onClick={() => resetResult(offset + pageSize)}
            >
              <ChevronRight />
            </Icon>
          </div>
        )}
      </div>
    </Modal>
  );
}

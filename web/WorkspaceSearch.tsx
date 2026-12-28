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
} from "lucide-react";
import { cache, call, date, invalidate, t, type Chat, type Item } from "./api";
import { useHub, descend, lineage } from "./state";
import { Modal, Issue, Busy, Field, CheckBox, Tabs, Empty, Icon } from "./ui";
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
  anchor?: string;
  preview: [string, string, string];
  updated: number;
  project?: string;
}
interface ResponsePage {
  items: Hit[];
  more: boolean;
}
interface Filters {
  project?: string;
  model?: string;
  since?: string;
  until?: string;
  shared?: boolean;
  archive?: boolean;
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
  const count = Object.values(filters).filter(Boolean).length;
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
  const body = { q: term, kind, zone, ...filters, offset, limit: pageSize };
  const pending = term !== query;
  const result = useQuery({
    queryKey: ["search", h.user.id, body],
    queryFn: ({ signal }) => call<ResponsePage>("search", "POST", body, signal),
    enabled: !pending,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 30000,
  });
  const entries = pending || result.error ? undefined : result.data?.items;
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
    jumpRequest.current?.abort();
    wait(false);
    report(undefined);
    page(next);
    if (list.current) list.current.scrollTop = 0;
  }
  function filter(change: Filters) {
    set({ ...filters, ...change });
    resetResult();
  }
  async function jump(row: Hit) {
    if (opening || pending) return;
    const controller = new AbortController();
    jumpRequest.current = controller;
    const { signal } = controller;
    report(undefined);
    wait(true);
    try {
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
        h.select(row.id, chat.meta.team ? undefined : tip, row.anchor);
      } else {
        const o = await call<Item>("items/" + row.id, "GET", undefined, signal);
        if (signal.aborted) return;
        if (o.rev !== row.rev || o.kind !== row.kind)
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
            anchor: row.anchor,
            source: !!row.anchor,
          });
        else if (o.kind === "project") h.fresh(o.id);
        else {
          h.open(o.kind + "Use", { o });
          return;
        }
      }
      h.close();
    } catch (error) {
      if (!signal.aborted) {
        report(error);
        void result.refetch();
      }
    } finally {
      if (!signal.aborted) wait(false);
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
    if (e.key === "Enter" && index < 0) {
      e.preventDefault();
      void jump(entries[0]);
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
              value={query}
              onChange={(e) => {
                type(e.target.value);
                resetResult();
              }}
            />
          </label>
          <button
            type="button"
            className="searchToggle"
            aria-expanded={expanded}
            aria-controls="search-filters"
            onClick={() => expand(!expanded)}
          >
            <SlidersHorizontal /> Filter{count > 0 && " · " + count}
          </button>
        </div>
        <div id="search-filters" hidden={!expanded}>
          <div className="cols">
            <Field label={t("Projekt", "Project")}>
              <select
                value={filters.project || ""}
                onChange={(e) => filter({ project: e.target.value })}
              >
                <option value="">{t("Alle Projekte", "All projects")}</option>
                {h.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("Modell", "Model")}>
              <select
                value={filters.model || ""}
                onChange={(e) => filter({ model: e.target.value })}
              >
                <option value="">{t("Alle Modelle", "All models")}</option>
                {h.catalog.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("Geändert ab", "Updated from")}>
              <input
                type="date"
                value={filters.since || ""}
                max={filters.until}
                onChange={(e) => filter({ since: e.target.value || undefined })}
              />
            </Field>
            <Field label={t("Bis einschließlich", "Through")}>
              <input
                type="date"
                min={filters.since}
                value={filters.until || ""}
                onChange={(e) => filter({ until: e.target.value || undefined })}
              />
            </Field>
            <CheckBox
              label={t("Nur Archiv", "Only archived")}
              value={!!filters.archive}
              onChange={(v) => filter({ archive: v })}
            />
            <CheckBox
              label={t("Mit mir geteilt", "Shared with me")}
              value={!!filters.shared}
              onChange={(v) => filter({ shared: v })}
            />
          </div>
          <button
            className="link"
            disabled={!count}
            onClick={() => {
              set({});
              resetResult();
            }}
          >
            {t("Filter zurücksetzen", "Clear filters")}
          </button>
        </div>
        <Tabs
          tabs={tabs}
          value={kind}
          change={(k) => {
            tab(k);
            resetResult();
          }}
        />
        {issue != null && <Issue error={issue} />}
        <div
          className="searchResults"
          ref={list}
          aria-busy={opening || pending || result.isLoading}
        >
          {result.error && !pending ? (
            <Issue error={result.error} retry={() => void result.refetch()} />
          ) : !entries ? (
            <Busy />
          ) : !entries.length ? (
            <Empty icon={Search} title={t("Keine Treffer", "No matches")} />
          ) : (
            entries.map((r) => {
              const Glyph = r.media ? Images : icons[r.kind];
              const [lead, match, tail] = r.preview;
              const heading = r.name === lead + match + tail;
              const preview = (
                <>
                  {lead}
                  {match && <mark>{match}</mark>}
                  {tail}
                </>
              );
              const project = h.projects.find((p) => p.id === r.project);
              return (
                <button
                  key={r.id + "." + (r.anchor || "")}
                  onClick={() => void jump(r)}
                  className="searchResult"
                  disabled={opening}
                >
                  <Glyph />
                  <span>
                    <span className="searchTitle">
                      {heading ? preview : r.name}
                    </span>
                    {!heading && <span className="searchText">{preview}</span>}
                    <small>
                      {[
                        tabs[r.media ? "media" : r.kind],
                        project?.name,
                        r.kind === "file" && r.anchor,
                        date(r.updated),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </button>
              );
            })
          )}
        </div>
        {(offset > 0 || result.data?.more) && !pending && (
          <div className="searchPages">
            <Icon
              label={t("Vorherige Treffer", "Previous results")}
              disabled={offset === 0}
              onClick={() => resetResult(Math.max(0, offset - pageSize))}
            >
              <ChevronLeft />
            </Icon>
            <span role="status">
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

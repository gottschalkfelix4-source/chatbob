import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useRef, type DragEvent } from "react";
import {
  Archive,
  ArrowLeft,
  CheckCheck,
  Folder,
  Pin,
  Users,
  X,
} from "lucide-react";
import {
  ApiError,
  call,
  post,
  good,
  invalidate,
  t,
  type Item,
  type List,
} from "./api";
import { useHub } from "./state";
import { Action, Drop, Icon, Issue, Modal, type Option } from "./ui";
import "./chatHistory.css";

type IndexKind = "project" | "chat";
export function useWorkspaceIndex(kind: IndexKind, owner: string) {
  const projects = kind === "project",
    size = projects ? 250 : 60;
  const key =
    "items?kind=" + kind + "&limit=" + size + (projects ? "" : "&pinned=true");
  const query = useInfiniteQuery({
    queryKey: [key, owner],
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) =>
      call<List>(key + "&offset=" + pageParam, "GET", undefined, signal),
    getNextPageParam: (last, _all, start) => {
      const next = start + last.items.length;
      return last.items.length && next < last.count ? next : undefined;
    },
  });
  const { fetchNextPage, hasNextPage, isFetching, error } = query;
  useEffect(() => {
    if (projects && hasNextPage && !isFetching && !error) void fetchNextPage();
  }, [projects, hasNextPage, isFetching, error, fetchNextPage]);
  const items = useMemo(() => {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status))
      return [];
    const seen = new Map<string, Item>();
    for (const page of query.data?.pages || [])
      for (const o of page.items) if (!seen.has(o.id)) seen.set(o.id, o);
    return [...seen.values()];
  }, [query.data, error]);
  return {
    items,
    more: () => void fetchNextPage({ cancelRefetch: false }),
    retry: () => void query.refetch(),
    hasNextPage,
    isFetching,
    error,
  };
}
type Options = (item: Item) => (Option | false)[];
type Choice = "pin" | "unpin" | "archive" | "restore" | "section";
const dragType = "application/x-chatbob-chat";
const eligible = (o: Item, owner: string) =>
  o.kind === "chat" &&
  o.owner === owner &&
  !!o.editable &&
  !o.meta.team &&
  !o.expires;
export function ProjectShortcut({
  item: o,
  options,
}: {
  item: Item;
  options: Options;
}) {
  const h = useHub(),
    [over, set] = useState(false);
  const accepts = (e: DragEvent) =>
    o.editable && e.dataTransfer.types.includes(dragType);
  return (
    <div
      className={"histItem" + (over ? " dropChat" : "")}
      onDragOver={(e) => {
        if (accepts(e)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          set(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          set(false);
      }}
      onDrop={(e) => {
        set(false);
        if (!accepts(e)) return;
        e.preventDefault();
        const id = e.dataTransfer.getData(dragType);
        const chat = h.chats.find((x) => x.id === id);
        if (chat && eligible(chat, h.user.id) && chat.project !== o.id)
          h.open("move", { o: chat, targetProject: o.id });
      }}
    >
      <button onClick={() => h.fresh(o.id)}>
        <Folder />
        <span>{o.name}</span>
      </button>
      <Drop align="end" items={options(o)} />
    </div>
  );
}

function ChatEntry({ item: o, options }: { item: Item; options: Options }) {
  const h = useHub(),
    [open, show] = useState(false);
  const timer = useRef<number | undefined>(undefined),
    ignore = useRef(false);
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  const current = o.id === h.cid && h.page === "chat";
  return (
    <div className={"histItem " + (current ? "current" : "")}>
      <button
        draggable={!h.mobile && eligible(o, h.user.id)}
        onDragStart={(e) => {
          if (!eligible(o, h.user.id)) return e.preventDefault();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(dragType, o.id);
        }}
        onPointerDown={(e) => {
          ignore.current = false;
          stop();
          if (e.pointerType === "touch")
            timer.current = window.setTimeout(() => {
              ignore.current = true;
              show(true);
            }, 540);
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onPointerLeave={stop}
        onPointerMove={(e) => {
          if (
            e.pointerType === "touch" &&
            (Math.abs(e.movementX) > 4 || Math.abs(e.movementY) > 4)
          )
            stop();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          stop();
          show(true);
        }}
        onClick={(e) => {
          if (ignore.current && e.detail) {
            ignore.current = false;
            return;
          }
          h.select(o.id);
        }}
        title={o.name}
        aria-current={current ? "page" : undefined}
      >
        {o.meta.pinned && <Pin />}
        {o.meta.team && <Users aria-label={t("Gruppenchat", "Group chat")} />}
        <span>{o.name}</span>
      </button>
      <Drop
        open={open}
        onOpenChange={show}
        align="end"
        label={t("Mehr zu ", "Options for ") + o.name}
        items={options(o)}
      />
    </div>
  );
}

function Organize({
  selection,
  archived,
  close,
  saved,
}: {
  selection: Item[];
  archived: boolean;
  close: () => void;
  saved: () => void;
}) {
  const [action, choose] = useState<Choice>(archived ? "restore" : "archive"),
    [section, edit] = useState("");
  const choices: Record<Choice, string> = {
    pin: t("Anheften", "Pin"),
    unpin: t("Lösen", "Unpin"),
    archive: t("Archivieren", "Archive"),
    restore: t("Aus Archiv holen", "Unarchive"),
    section: t("Abschnitt ändern", "Change section"),
  };
  const [name, value] = (
    {
      pin: ["pinned", true],
      unpin: ["pinned", false],
      archive: ["archive", true],
      restore: ["archive", false],
      section: ["section", section.trim()],
    } as const
  )[action];
  const changed = (o: Item) =>
    (o.meta[name] ?? (name === "section" ? "" : false)) !== value;
  const count = selection.filter(changed).length;
  return (
    <Modal
      title={t("Chats organisieren", "Organize chats")}
      close={close}
      size="medium"
    >
      <div className="stack">
        <label>
          {t("Aktion", "Action")}
          <select
            value={action}
            onChange={(e) => choose(e.target.value as Choice)}
          >
            {Object.entries(choices)
              .filter(([id]) => id !== (archived ? "archive" : "restore"))
              .map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        {action === "section" && (
          <label>
            {t("Neuer Abschnitt", "New section")}
            <input
              value={section}
              onChange={(e) => edit(e.target.value)}
              maxLength={120}
              placeholder={t(
                "Leer lassen zum Entfernen",
                "Leave blank to remove",
              )}
            />
          </label>
        )}
        <strong>
          {count} {t("von", "of")} {selection.length}{" "}
          {t("Chats ändern sich", "chats will change")}
        </strong>
        <div className="historyPreview scroll">
          {selection.map((o) => (
            <div key={o.id}>
              <span>{o.name}</span>
              <small>
                {!changed(o)
                  ? t("Unverändert", "No change")
                  : action === "section"
                    ? (o.meta.section || "—") + " → " + (section.trim() || "—")
                    : choices[action]}
              </small>
            </div>
          ))}
        </div>
        <small>
          {t(
            "Inhalte, Projekte und Zugriffe bleiben erhalten. Die Sortierung geteilter Chats ändert sich auch für andere Leser.",
            "Content, projects and access are preserved. Other readers also see changes to shared chat organization.",
          )}
        </small>
        {action === "archive" && (
          <small>
            {t(
              "Die Chats bleiben im Archiv und in der Suche erreichbar.",
              "Chats remain available in the archive and search.",
            )}
          </small>
        )}
        <div className="row end wrap">
          <button onClick={close}>{t("Abbrechen", "Cancel")}</button>
          <Action
            className="primary"
            disabled={!count}
            onRun={async () => {
              try {
                const result = await post<{ changed: number }>(
                  "chat/organize",
                  {
                    operation: action,
                    section: action === "section" ? section.trim() : "",
                    items: selection.map(({ id, updated, rev }) => ({
                      id,
                      updated,
                      rev,
                    })),
                  },
                );
                saved();
                good(
                  result.changed + t(" Chats aktualisiert", " chats updated"),
                );
              } finally {
                await invalidate("items", "chats", "search");
              }
            }}
          >
            {t("Änderung übernehmen", "Apply change")}
          </Action>
        </div>
      </div>
    </Modal>
  );
}

function group(chats: Item[], archived: boolean) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const daysAgo = (n: number) => {
    const d = new Date(midnight);
    return d.setDate(d.getDate() - n);
  };
  const yesterday = daysAgo(1),
    week = daysAgo(7);
  const groups = new Map<
    string,
    { key: string; order: number; label: string; chats: Item[] }
  >();
  for (const o of chats) {
    if (!!o.meta.archive !== archived) continue;
    const [order, label]: [number, string] = o.meta.pinned
      ? [0, t("Angeheftet", "Pinned")]
      : o.meta.section
        ? [1, o.meta.section]
        : o.updated >= +midnight
          ? [2, t("Heute", "Today")]
          : o.updated >= yesterday
            ? [3, t("Gestern", "Yesterday")]
            : o.updated >= week
              ? [4, t("Letzte 7 Tage", "Last 7 days")]
              : [5, t("Älter", "Earlier")];
    const key = order + ":" + label;
    const bucket = groups.get(key) || {
      key,
      order,
      label,
      chats: [] as Item[],
    };
    bucket.chats.push(o);
    groups.set(key, bucket);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order);
}

export default function ChatHistory({
  index,
  options,
}: {
  index: ReturnType<typeof useWorkspaceIndex>;
  options: Options;
}) {
  const h = useHub(),
    [archived, archive] = useState(false),
    [selected, select] = useState<string[] | null>(null),
    [preview, review] = useState<Item[]>();
  function reset() {
    select(null);
    review(undefined);
  }
  const rows = group(index.items, archived);
  const chosen = index.items.filter(
    (o) => selected?.includes(o.id) && eligible(o, h.user.id),
  );
  if (!index.items.length && !index.error) return null;
  return (
    <>
      <div className={"historyActions" + (selected ? " selecting" : "")}>
        {!selected ? (
          <>
            <span>
              {archived ? t("Archiv", "Archive") : t("Chats", "Chats")}
            </span>
            <Icon
              label={
                archived
                  ? t("Zum Verlauf", "Back to history")
                  : t("Archiv anzeigen", "Show archive")
              }
              onClick={() => archive(!archived)}
            >
              {archived ? <ArrowLeft /> : <Archive />}
            </Icon>
            {rows.length > 0 && (
              <Icon
                label={t("Chats auswählen", "Select chats")}
                onClick={() => select([])}
              >
                <CheckCheck />
              </Icon>
            )}
          </>
        ) : (
          <>
            <button
              className="quiet"
              disabled={!chosen.length}
              onClick={() => review(chosen)}
            >
              {t("Organisieren", "Organize")} ({chosen.length})
            </button>
            <Icon label={t("Auswahl beenden", "End selection")} onClick={reset}>
              <X />
            </Icon>
          </>
        )}
      </div>
      {selected && (
        <small className="historyHint">
          {t(
            "Bis zu 100 eigene Einzelchats auswählen.",
            "Select up to 100 of your own individual chats.",
          )}
        </small>
      )}
      {rows.map(({ label, chats, key }) => (
        <div key={key}>
          <div className="sectionLabel">{label}</div>
          {chats.map((o) =>
            !selected ? (
              <ChatEntry key={o.id} item={o} options={options} />
            ) : (
              <label key={o.id} className="historyCheck">
                <input
                  type="checkbox"
                  checked={selected.includes(o.id)}
                  disabled={
                    !eligible(o, h.user.id) ||
                    (!selected.includes(o.id) && chosen.length >= 100)
                  }
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...selected, o.id]
                        : selected.filter((id) => id !== o.id),
                    )
                  }
                />
                <span>{o.name}</span>
              </label>
            ),
          )}
        </div>
      ))}
      {!rows.length && !index.hasNextPage && (
        <small className="historyHint">
          {archived
            ? t("Das Archiv ist leer.", "The archive is empty.")
            : t("Keine aktuellen Chats.", "No active chats.")}
        </small>
      )}
      {index.error ? (
        <Issue error={index.error} retry={index.retry} />
      ) : (
        index.hasNextPage && (
          <button
            className="quiet"
            disabled={index.isFetching}
            onClick={index.more}
          >
            {t("Mehr laden", "Show more")}
          </button>
        )
      )}
      {preview && (
        <Organize
          selection={preview}
          archived={archived}
          close={() => review(undefined)}
          saved={reset}
        />
      )}
    </>
  );
}

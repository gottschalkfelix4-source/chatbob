import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  Star,
  Archive,
  History,
  X,
  Tag,
} from "lucide-react";
import {
  date,
  del,
  good,
  invalidate,
  patch,
  post,
  size,
  t,
  call,
  type Item,
  type List,
} from "./api";
import { useHub } from "./state";
import { Action, Icon, type Option } from "./ui";
import "./library.css";

interface Catalog extends List {
  recentDays?: number;
  bytes: number;
  stored: number;
  types: string[];
  folders: { name: string; path: string; count: number }[];
}

const defaults = {
  filter: "active",
  sort: "updated",
  folder: "",
  q: "",
  ext: "",
  trash: false,
  offset: 0,
};
const pageSize = 60;

export function useLibrary(project?: string) {
  const [filters, set] = useState(defaults);
  const [selected, select] = useState<Item[]>([]);
  const top = useRef<HTMLDivElement>(null);
  function change(next: Partial<typeof defaults>) {
    set((old) => ({ ...old, offset: 0, ...next }));
    select([]);
  }
  const { filter, sort, folder, q, ext, offset, trash } = filters;
  const params = new URLSearchParams({
    mode: filter,
    sort,
    folder,
    q,
    ext,
    offset: String(offset),
    trash: String(trash),
    limit: String(pageSize),
  });
  if (project) params.set("project", project);
  const path = "items/library/files?" + params;
  const owner = useHub().user.id;
  const response = useQuery<Catalog, Error>({
    queryKey: [path, owner],
    queryFn: ({ signal }) => call<Catalog>(path, "GET", undefined, signal),
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 30000,
  });
  // A share may have been granted or withdrawn in another session since
  // the last visit. Never show a cached listing before a fresh rights check.
  const query = {
    data:
      response.isFetchedAfterMount && !response.error
        ? response.data
        : undefined,
    error: response.error,
    refetch: response.refetch,
  };
  const visible = selected.filter((item) =>
    query.data?.items.some(
      (o) => o.id === item.id && o.actions?.includes("edit"),
    ),
  );
  const count = query.data?.count;
  useEffect(() => {
    if (count !== undefined && offset && offset >= count) {
      change({
        offset: Math.max(0, Math.ceil(count / pageSize) - 1) * pageSize,
      });
    }
  }, [count, offset]);
  useEffect(() => {
    set(defaults);
    select([]);
  }, [project]);
  function check(item: Item, on: boolean) {
    select((old) =>
      on ? [...old, item] : old.filter((v) => v.id !== item.id),
    );
  }
  return {
    ...filters,
    change,
    query,
    selected: visible,
    select,
    check,
    top,
    project,
  };
}

type Library = ReturnType<typeof useLibrary>;

export function LibraryFilters({
  lib,
  pick = false,
}: {
  lib: Library;
  pick?: boolean;
}) {
  const h = useHub();
  const { filter, sort, ext, folder, trash, change, query } = lib;
  const [more, setMore] = useState(false);
  const crumbs = folder ? folder.split("/") : [];
  const types = query.data?.types || [];
  const folders = query.data?.folders || [];
  const atRoot = !crumbs.length;
  const options = [
    ["active", t("Alle Dateien", "All files")],
    ["favorite", t("Favoriten", "Favorites")],
    ["recent", t("Zuletzt geöffnet", "Recently opened")],
    ["mine", t("Meine Dateien", "My files")],
    ["shared", t("Mit mir geteilt", "Shared with me")],
    ["duplicates", t("Duplikate", "Duplicates")],
    ["archive", t("Archiv", "Archive")],
  ];
  return (
    <>
      <div className="catalogFilters">
        {!trash && (
          <select
            aria-label={t("Dateibereich", "File view")}
            value={filter}
            onChange={(e) =>
              change({
                filter: e.target.value,
                folder: "",
                ext: "",
                sort: "updated",
              })
            }
          >
            {options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={t("Dateityp", "File type")}
          value={ext}
          onChange={(e) => change({ ext: e.target.value })}
        >
          <option value="">{t("Alle Typen", "All types")}</option>
          {[...new Set(ext ? [ext, ...types] : types)].map((x) => (
            <option key={x} value={x}>
              {x.toUpperCase()}
            </option>
          ))}
        </select>
        <select
          aria-label={t("Sortieren", "Sort")}
          value={sort}
          onChange={(e) => change({ sort: e.target.value })}
        >
          <option value="updated">
            {trash
              ? t("Löschdatum", "Deletion date")
              : filter === "recent"
                ? t("Zuletzt geöffnet", "Last opened")
                : filter === "duplicates"
                  ? t("Gleicher Inhalt", "Same content")
                  : t("Zuletzt geändert", "Last modified")}
          </option>
          <option value="name">{t("Name A–Z", "Name A–Z")}</option>
          <option value="size">{t("Größe", "Size")}</option>
        </select>
      </div>
      {!trash && filter === "recent" && (
        <div className="row wrap caption">
          <span>
            {t(
              query.data?.recentDays === 1
                ? "Letzte 24 Stunden. Der Zeitpunkt ist nur für dich sichtbar."
                : "Deine letzten " +
                    (query.data?.recentDays ?? 30) +
                    " Tage. Der Zeitpunkt ist nur für dich sichtbar.",
              query.data?.recentDays === 1
                ? "Last 24 hours. Only you can see these times."
                : "Your last " +
                    (query.data?.recentDays ?? 30) +
                    " days. Only you can see these times.",
            )}
          </span>
          {!pick && !!query.data?.count && (
            <Action
              className="quiet"
              onRun={async () => {
                await del(
                  "items/library/opened?actor=" + encodeURIComponent(h.user.id),
                );
                await invalidate("items/library/");
                good(
                  t(
                    "Liste geleert. Deine Dateien bleiben erhalten.",
                    "Opening history removed. Your files are unchanged.",
                  ),
                );
              }}
            >
              <History />
              {t("Liste leeren", "Clear list")}
            </Action>
          )}
        </div>
      )}
      {!trash && filter === "duplicates" && (
        <small>
          {t(
            "Dateien mit identischem Inhalt in dieser Ansicht. Verglichen wird die jeweils aktuelle Version.",
            "Files with identical content in this view. The current version of each file is compared.",
          )}
        </small>
      )}
      {(!atRoot || folders.length > 0) && (
        <nav
          aria-label={t("Dateiordner", "File folders")}
          className="catalogFolders"
        >
          {!atRoot && (
            <div className="row wrap">
              <button className="quiet" onClick={() => change({ folder: "" })}>
                <FolderOpen />
                {t("Alle Ordner", "All folders")}
              </button>
              {crumbs.map((name, i) => (
                <span className="row" key={i}>
                  <ChevronRight />
                  <button
                    className="quiet"
                    aria-current={
                      i === crumbs.length - 1 ? "location" : undefined
                    }
                    onClick={() =>
                      change({ folder: crumbs.slice(0, i + 1).join("/") })
                    }
                  >
                    {name}
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="row wrap">
            {folders.slice(0, more ? undefined : 6).map((f) => (
              <button
                key={f.path}
                className="quiet"
                onClick={() => {
                  setMore(false);
                  change({ folder: f.path });
                }}
              >
                <Folder />
                {f.name}
                <small>{f.count}</small>
              </button>
            ))}
            {folders.length > 6 && (
              <button className="quiet" onClick={() => setMore(!more)}>
                {more
                  ? t("Weniger", "Show less")
                  : t("Mehr Ordner", "More folders") +
                    " (" +
                    (folders.length - 6) +
                    ")"}
              </button>
            )}
          </div>
        </nav>
      )}
    </>
  );
}

export function CatalogSummary({ lib }: { lib: Library }) {
  const { query, trash, offset } = lib;
  const d = query.data;
  if (!d) return null;
  return (
    <div className="catalogSummary caption" role="status">
      <span>
        {trash && t("Papierkorb · ", "Trash · ")}
        {d.count > pageSize &&
          offset + 1 + "–" + (offset + d.items.length) + " / "}
        {d.count} {d.count === 1 ? t("Datei", "file") : t("Dateien", "files")} ·{" "}
        {size(d.bytes)}
      </span>
      {d.stored > d.bytes && (
        <span>
          {size(d.stored)} {t("inkl. Versionen", "incl. versions")}
        </span>
      )}
    </div>
  );
}

export function CatalogPages({ lib }: { lib: Library }) {
  const { query, change, offset, top } = lib;
  if (!query.data || query.data.count <= pageSize) return null;
  const count = query.data.count;
  function step(steps: number) {
    change({ offset: offset + steps * pageSize });
    top.current?.scrollIntoView({ block: "start" });
    top.current?.querySelector("input")?.focus({ preventScroll: true });
  }
  return (
    <nav
      className="catalogPages row"
      aria-label={t("Dateiseiten", "File pages")}
    >
      <Icon
        label={t("Vorherige Dateien", "Previous files")}
        disabled={!offset}
        onClick={() => step(-1)}
      >
        <ChevronLeft />
      </Icon>
      <span>
        {Math.floor(offset / pageSize) + 1} / {Math.ceil(count / pageSize)}
      </span>
      <Icon
        label={t("Weitere Dateien", "Next files")}
        disabled={offset + pageSize >= count}
        onClick={() => step(1)}
      >
        <ChevronRight />
      </Icon>
    </nav>
  );
}

export function Organize({ lib }: { lib: Library }) {
  const h = useHub();
  const { query, selected, select, folder, filter, change } = lib;
  const [action, edit] = useState("");
  const [value, setValue] = useState("");
  const archived = filter === "archive";
  const options = [
    { key: "folder", label: t("Ablegen", "Organize"), Icon: Folder },
    { key: "tag", label: t("Tag hinzufügen", "Add tag"), Icon: Tag },
    {
      key: "archive",
      label: archived
        ? t("Aus Archiv holen", "Unarchive")
        : t("Archivieren", "Archive"),
      Icon: Archive,
    },
  ];
  const stale = selected.some(
    (x) =>
      !query.data?.items.some(
        (o) =>
          o.id === x.id &&
          o.rev === x.rev &&
          o.updated === x.updated &&
          o.actions?.includes("edit"),
      ),
  );
  const editable = (query.data?.items || []).filter((o) =>
    o.actions?.includes("edit"),
  );
  if (!selected.length) return null;
  async function apply() {
    const data = await post("items/library/organize", {
      actor: h.user.id,
      action,
      value: action === "archive" ? !archived : value,
      files: selected.map(({ id, rev, updated }) => ({ id, rev, updated })),
    });
    good(
      data.count === 1
        ? t("Eine Datei aktualisiert", "One file updated")
        : data.count + " " + t("Dateien aktualisiert", "files updated"),
    );
    edit("");
    const name = value
      .split("/")
      .map((v) => v.trim())
      .filter(Boolean)
      .join("/");
    change(action === "folder" ? { folder: name, q: "", ext: "" } : {});
    await invalidate("items", "files");
  }
  return (
    <div className="catalogOrganize">
      <div className="row wrap">
        <strong>
          {selected.length} {t("ausgewählt", "selected")}
        </strong>
        {!action && !stale && (
          <>
            {editable.length > selected.length && (
              <button className="quiet" onClick={() => select(editable)}>
                {t("Seite auswählen", "Select page")}
              </button>
            )}
            {options.map(({ key, label, Icon: Mark }) => (
              <button
                key={key}
                onClick={() => {
                  edit(key);
                  setValue(key === "folder" ? folder : "");
                }}
              >
                <Mark />
                {label}
              </button>
            ))}
            {selected.length <= 25 && h.can("knowledge") && (
              <button
                onClick={() =>
                  h.open("collection", {
                    ids: selected.map((o) => o.id),
                    selected,
                    project: lib.project,
                  })
                }
              >
                {t("Sammlung erstellen", "Create collection")}
              </button>
            )}
          </>
        )}
        <Icon
          label={t("Auswahl aufheben", "Clear selection")}
          onClick={() => select([])}
        >
          <X />
        </Icon>
      </div>
      {stale ? (
        <span role="alert">
          {t(
            "Auswahl hat sich geändert. Bitte erneut auswählen.",
            "Selection changed. Please select again.",
          )}
        </span>
      ) : (
        action && (
          <>
            <small>
              {t(
                "Die Änderung ist für alle mit Zugriff sichtbar.",
                "The change is visible to everyone with access.",
              )}
            </small>
            <div className="row wrap">
              {action === "archive" ? (
                <span>
                  {archived
                    ? t("Aus Archiv holen?", "Unarchive files?")
                    : t("Auswahl archivieren?", "Archive selection?")}
                </span>
              ) : (
                <input
                  autoFocus
                  className="grow"
                  maxLength={action === "tag" ? 120 : 300}
                  aria-label={
                    action === "folder"
                      ? t("Zielordner", "Destination folder")
                      : t("Neuer Tag", "New tag")
                  }
                  placeholder={
                    action === "folder"
                      ? t(
                          "Ordner / Unterordner oder leer",
                          "Folder / subfolder or blank",
                        )
                      : t("Neuer Tag", "New tag")
                  }
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              )}
              <Action
                className="primary"
                onRun={apply}
                disabled={action === "tag" && !value.trim()}
              >
                {t("Anwenden", "Apply")}
              </Action>
              <button onClick={() => edit("")}>
                {t("Abbrechen", "Cancel")}
              </button>
            </div>
          </>
        )
      )}
    </div>
  );
}

export function fileOrigin(origin: string) {
  return (
    (
      {
        chat: t("Im Chat erstellt", "Created in chat"),
        editor: t("Erstellt", "Created"),
        upload: t("Hochgeladen", "Uploaded"),
        conversion: t("Konvertiert", "Converted"),
        copy: t("Kopie", "Copy"),
        media: t("Medien", "Media"),
        analysis: t("Analyse", "Analysis"),
        template: t("Vorlage", "Template"),
      } as Record<string, string>
    )[origin] || ""
  );
}
export function FileDetails({ o, compact }: { o: Item; compact?: boolean }) {
  const h = useHub();
  const scope = o.project
    ? h.projects.find((x) => x.id === o.project)?.name ||
      t("Projekt", "Project")
    : o.owner === h.user.id
      ? t("Persönlich", "Personal")
      : t("Freigabe", "Shared");
  const extra = [
    o.ownerName,
    scope,
    o.local ? t("Nur lokal", "Local only") : "",
    o.meta.folder,
    o.meta.tags?.map((tag: string) => "#" + tag).join(" "),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <strong>
        {o.meta.favorite && (
          <Star
            aria-label={t("Favorit", "Favorite")}
            className="fileFavorite"
          />
        )}{" "}
        {o.name}
      </strong>
      <small>
        {o.meta.ext?.toUpperCase()} · v{o.rev} · {size(o.meta.size)} ·{" "}
        {date(o.updated)}
      </small>
      {!compact && <small>{extra}</small>}
      {!compact && (
        <small>
          {[
            fileOrigin(o.meta.origin),
            o.opened ? t("Geöffnet ", "Opened ") + date(o.opened) : "",
            o.duplicates
              ? t("Identische Kopien", "Identical copies") + " " + o.duplicates
              : "",
            o.stored > o.meta.size
              ? size(o.stored) + " " + t("inkl. Versionen", "incl. versions")
              : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
      )}
    </>
  );
}
export function favorite(o: Item): Option {
  return {
    icon: Star,
    label: o.meta.favorite
      ? t("Aus Favoriten entfernen", "Remove from favorites")
      : t("Als Favorit markieren", "Add to favorites"),
    click: async () => {
      await patch("items/" + o.id, {
        updated: o.updated,
        meta: { favorite: !o.meta.favorite },
      });
      await invalidate("items");
    },
  };
}

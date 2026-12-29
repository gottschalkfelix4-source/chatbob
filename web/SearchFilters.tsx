import { useQuery } from "@tanstack/react-query";
import { call, region, t } from "./api";
import { Field, Issue } from "./ui";

export type Filters = {
  project?: string;
  model?: string;
  since?: string;
  until?: string;
  sharing?: "" | "incoming" | "outgoing" | "private";
  archive?: boolean | null;
  area?: "" | "name" | "content";
  ext?: string;
};
type Option = { id: string; name: string };
type Choices = { actor: string; projects: Option[]; models: Option[] };

export function supportsModel(kind: string) {
  return ["", "chat", "snapshot"].includes(kind);
}
export function supportsContent(kind: string) {
  return supportsModel(kind) || ["file", "media"].includes(kind);
}
export function supportsExtension(kind: string) {
  return ["", "file", "media"].includes(kind);
}

export default function SearchFilters({
  actor,
  epoch,
  kind,
  value,
  change,
  clear,
  count,
}: {
  actor: string;
  epoch: number;
  kind: string;
  value: Filters;
  change: (v: Filters) => void;
  clear: () => void;
  count: number;
}) {
  // Do not display stale project names copied from the sidebar after a grant has expired.
  const options = useQuery({
    queryKey: ["search", "options", actor, epoch],
    queryFn: async ({ signal }) => {
      const current = await call<Choices>(
        "search/options",
        "POST",
        { actor },
        signal,
      );
      const order = new Intl.Collator(region, {
        numeric: true,
        sensitivity: "base",
      });
      const byName = (a: Option, b: Option) => order.compare(a.name, b.name);
      current.projects.sort(byName);
      current.models.sort(byName);
      return current;
    },
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
    networkMode: "always",
  });
  const fresh =
    !options.error && options.data?.actor === actor ? options.data : undefined;
  function choices(rows: Option[] | undefined, selected?: string) {
    return (
      <>
        {selected && !rows?.some((o) => o.id === selected) && (
          <option value={selected} disabled>
            {options.isLoading
              ? t("Wird geladen …", "Loading…")
              : t("Nicht verfügbar", "Unavailable")}
          </option>
        )}
        {rows?.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </>
    );
  }
  return (
    <div className="searchFilters">
      {options.error && (
        <Issue error={options.error} retry={() => void options.refetch()} />
      )}
      <div className="searchFields">
        <Field label={t("Projekt", "Project")}>
          <select
            value={value.project || ""}
            onChange={(e) => change({ project: e.target.value })}
          >
            <option value="">{t("Alle Projekte", "All projects")}</option>
            {choices(fresh?.projects, value.project)}
          </select>
        </Field>
        {supportsModel(kind) && (
          <Field label={t("Modell", "Model")}>
            <select
              value={value.model || ""}
              onChange={(e) =>
                change({
                  model: e.target.value,
                  area: "",
                  ...(e.target.value ? { ext: "" } : {}),
                })
              }
            >
              <option value="">{t("Alle Modelle", "All models")}</option>
              {choices(fresh?.models, value.model)}
            </select>
          </Field>
        )}
        {supportsContent(kind) && !value.model && (
          <Field label={t("Durchsuchen", "Search in")}>
            <select
              value={value.area || ""}
              onChange={(e) =>
                change({ area: e.target.value as Filters["area"] })
              }
            >
              <option value="">
                {t("Titel und Inhalte", "Titles and content")}
              </option>
              <option value="name">{t("Nur Titel", "Titles only")}</option>
              <option value="content">
                {t("Nur Inhalte", "Content only")}
              </option>
            </select>
          </Field>
        )}
        {supportsExtension(kind) && !value.model && (
          <Field label={t("Dateiendung", "File extension")}>
            <input
              type="text"
              autoComplete="off"
              maxLength={20}
              placeholder={t("z. B. PDF", "e.g. PDF")}
              value={value.ext || ""}
              onChange={(e) =>
                change({ ext: e.target.value.replace(/[^a-z0-9]/gi, "") })
              }
            />
          </Field>
        )}
        <Field label={t("Geändert ab", "Updated from")}>
          <input
            type="date"
            value={value.since || ""}
            max={value.until}
            onChange={(e) => change({ since: e.target.value || undefined })}
          />
        </Field>
        <Field label={t("Bis einschließlich", "Through")}>
          <input
            type="date"
            min={value.since}
            value={value.until || ""}
            onChange={(e) => change({ until: e.target.value || undefined })}
          />
        </Field>
        {kind !== "task" && (
          <>
            <Field label={t("Archiv", "Archive")}>
              <select
                value={
                  value.archive === null
                    ? "all"
                    : value.archive
                      ? "only"
                      : "current"
                }
                onChange={(e) =>
                  change({
                    archive:
                      e.target.value === "all"
                        ? null
                        : e.target.value === "only",
                  })
                }
              >
                <option value="current">
                  {t("Ohne Archiv", "Exclude archived")}
                </option>
                <option value="all">
                  {t("Mit Archiv", "Include archived")}
                </option>
                <option value="only">{t("Nur Archiv", "Only archived")}</option>
              </select>
            </Field>
            <Field label={t("Freigabe", "Sharing")}>
              <select
                value={value.sharing || ""}
                onChange={(e) =>
                  change({ sharing: e.target.value as Filters["sharing"] })
                }
              >
                <option value="">{t("Beliebig", "Any")}</option>
                <option value="incoming">
                  {t("Mit mir geteilt", "Shared with me")}
                </option>
                <option value="outgoing">
                  {t("Von mir geteilt", "Shared by me")}
                </option>
                <option value="private">{t("Privat", "Private")}</option>
              </select>
            </Field>
          </>
        )}
      </div>
      <button className="link" disabled={!count} onClick={clear}>
        {t("Filter zurücksetzen", "Clear filters")}
      </button>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  Database,
  FileText,
  Paperclip,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import {
  type Item,
  type Obj,
  type Ref,
  call,
  date,
  del,
  good,
  invalidate,
  region,
  t,
} from "./api";
import { useHub } from "./state";
import { Action, Busy, CheckBox, Field, Icon, Issue } from "./ui";
import "./knowledge.css";

const access = (v: string) =>
  (
    ({
      project: t("Projekt", "Project"),
      shared: t("Geteilt", "Shared"),
      private: t("Privat", "Private"),
    }) as Obj
  )[v];
const cost = (n: number | null) =>
  n == null
    ? t("Preis unbekannt", "Price unknown")
    : n.toLocaleString(region, { maximumFractionDigits: 7 }) + " EUR";
const modes = () => ({
  any: t("Beste Treffer", "Best matches"),
  all: t("Alle Begriffe", "All terms"),
  phrase: t("Genaue Wortfolge", "Exact phrase"),
});
type Mode = keyof ReturnType<typeof modes>;
const method = (hit: Obj) => {
  const lexical = hit.lexical > 0;
  const vector = hit.semantic != null && hit.semantic > 0;
  if (lexical && vector)
    return t("Volltext und Bedeutung", "Full text and meaning");
  if (vector) return t("Bedeutung", "Meaning");
  if (lexical) return t("Volltext", "Full text");
  return t("Neusortierung", "Rerank");
};
const state = (row: Obj) =>
  (
    ({
      missing: t("Nicht aufgebaut", "Not built"),
      ready: t("Aktuell", "Current"),
      stale: t("Modell geändert", "Model changed"),
      historical: t("Veraltet", "Outdated"),
    }) as Obj
  )[row.state] +
  (row.rev
    ? " · v" + row.rev + " · " + row.count + " " + t("Abschnitte", "sections")
    : "");
function Review({
  plan,
  accept,
  busy,
  cancel,
}: {
  plan: Obj;
  accept: () => Promise<void>;
  busy: boolean;
  cancel: () => void;
}) {
  return (
    <section
      className="callout knowledgeReview"
      aria-label={t("Übermittlung prüfen", "Review transfer")}
    >
      <strong>{t("Übermittlung prüfen", "Review transfer")}</strong>
      {plan.query && (
        <p>
          {modes()[plan.match as Mode]} · {plan.query}
        </p>
      )}
      <p>
        {plan.files.map((file: Obj) => file.name + " v" + file.rev).join(", ")}
      </p>
      {plan.query && plan.match !== "any" && (
        <p>
          {t("Nach dem Textfilter", "After filtering")} · {plan.candidates} /{" "}
          {plan.sections} {t("Abschnitte", "passages")}
        </p>
      )}
      {plan.targets.map((service: Obj) => (
        <div className="knowledgeRoute" key={service.kind}>
          <strong>
            {service.kind === "embedding"
              ? "Embeddings"
              : t("Neusortierung", "Reranking")}{" "}
            · {service.model} ·{" "}
            {service.external
              ? t("Extern", "External")
              : t("Intern", "Internal")}
          </strong>
          <code>{service.endpoint}</code>
          {!!plan.query && service.calls > 0 && !service.pieces && (
            <p>
              {t(
                "Nur die Frage. Der aktuelle Vektorindex bleibt auf diesem Server.",
                "Only the question. The current vector index stays on this server.",
              )}
            </p>
          )}
          {service.sources?.length > 0 && (
            <details className="expand">
              <summary>
                {service.selectionPending
                  ? t(
                      "Mögliche Quellen nach dem Vektorvergleich",
                      "Possible sources after comparing vectors",
                    )
                  : t(
                      "Übermittelte Abschnitte je Quelle",
                      "Passages to send by source",
                    )}
              </summary>
              {service.sources.map((file: Obj, i: number) => (
                <p key={i}>
                  {file.name} · v{file.rev}
                  {service.selectionPending ? "" : " · " + file.count}
                </p>
              ))}
            </details>
          )}
          <p>
            {t("Textabschnitte", "Passages")} · {service.pieces} ·{" "}
            {t("Aufrufe", "Requests")} · {service.calls} · {cost(service.cost)}
          </p>
        </div>
      ))}
      {plan.limited && (
        <p>
          {t(
            "Für einen Teil der Quellen fehlt ein aktueller Vektorindex. Die Suche vergleicht bis zu 127 weitere Textabschnitte semantisch. Weitere Treffer beruhen auf Volltext.",
            "Some sources lack a current vector index. Up to 127 additional passages are compared semantically. Other matches use full text.",
          )}
        </p>
      )}
      {plan.warnings.length > 0 && (
        <p>
          {t(
            "Du näherst dich einem Kontingent.",
            "You are approaching a usage limit.",
          )}
        </p>
      )}
      <p>
        {plan.cost == null
          ? t(
              "Der Dienst kann Kosten verursachen. Mindestens eine Preisangabe fehlt.",
              "The service may incur charges. At least one price is unknown.",
            )
          : t("Kostenobergrenze", "Cost ceiling") + " · " + cost(plan.cost)}
      </p>
      <div className="row wrap">
        <button onClick={cancel} disabled={busy}>
          {t("Abbrechen", "Cancel")}
        </button>
        <Action onRun={accept} className="primary" disabled={busy}>
          <Check />
          {t("Datenübermittlung bestätigen", "Confirm transfer")}
        </Action>
      </div>
    </section>
  );
}

export default function Knowledge({ o }: { o: Item }) {
  const h = useHub();
  const [query, ask] = useState(""),
    [match, setMatch] = useState<Mode>("any"),
    [filter, setFilter] = useState(""),
    [expanded, expand] = useState(false),
    [semantic, sem] = useState(false),
    [rerank, rank] = useState(false);
  const [selected, choose] = useState<string[] | null>(null),
    [versions, setVersion] = useState<Record<string, number>>({});
  const [out, setOut] = useState<{ key: string; items: Obj[] }>();
  const [preview, setPlan] = useState<Obj>();
  const [error, setError] = useState<unknown>(),
    [busy, wait] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams();
  if (o.project) params.set("project", o.project);
  if (Object.keys(versions).length)
    params.set(
      "versions",
      Object.entries(versions)
        .map(([id, rev]) => id + ":" + rev)
        .join(","),
    );
  const path =
    "knowledge/collections/" + o.id + (params.size ? "?" + params : "");
  const status = useQuery<Obj, Error>({
    queryKey: [path, h.user.id],
    queryFn: ({ signal }) => call<Obj>(path, "GET", undefined, signal),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 12000,
  });
  const data = status.data;
  const sources: Obj[] = data?.items || [];
  const shown = sources.filter((f) =>
    f.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const active = sources.filter(
    (f) => selected === null || selected.includes(f.id),
  );
  const files = active.map((f) => ({
    id: f.id,
    rev: f.selected,
    current: f.rev,
    binding: f.binding,
  }));
  const historic = active.filter((f) => f.selected !== f.rev).length;
  const local = !!(
    h.local ||
    h.project?.local ||
    h.chat?.local ||
    data?.local ||
    active.some((f) => f.local)
  );
  const currentProject = h.chat?.project || h.project?.id;
  const sameArea = (currentProject ?? null) === (data?.project ?? null);
  const targets = {
    embedding: h.catalog.services.embedding,
    rerank: h.catalog.services.rerank,
  };
  const key = JSON.stringify([
    h.user.id,
    h.cid,
    currentProject,
    o.id,
    data?.rev,
    files,
    query,
    match,
    semantic,
    rerank,
    local,
    targets,
  ]);
  const results = key === out?.key ? out.items : undefined;
  const plan = preview?.key === key ? preview : undefined;
  const blocked = !!(
    (semantic &&
      (!targets.embedding || (targets.embedding.external && local))) ||
    (rerank && (!targets.rerank || (targets.rerank.external && local)))
  );
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (preview || out || error) end.current?.scrollIntoView({ block: "end" });
  }, [preview, out, error]);
  function toggle(id: string, include: boolean) {
    choose(
      include
        ? [...new Set([...active.map((f) => f.id), id])]
        : active.filter((f) => f.id !== id).map((f) => f.id),
    );
  }
  async function refresh() {
    await invalidate("knowledge", "catalog", "items");
  }
  async function useHit(hit: Obj, attach: boolean) {
    if (busy || controller.current) return;
    const change = attach && (currentProject ?? null) !== (hit.project ?? null);
    if (
      change &&
      !confirm(
        hit.project
          ? t(
              "Einen neuen Chat im Projekt der Quelle öffnen und diese Fundstelle anhängen?",
              "Start a new chat in the source project and attach this passage?",
            )
          : t(
              "Einen neuen persönlichen Chat öffnen und diese Fundstelle anhängen?",
              "Start a personal chat and attach this passage?",
            ),
      )
    )
      return;
    const signal = new AbortController();
    controller.current = signal;
    setError(undefined);
    wait(true);
    try {
      const source = await call<Ref & { project?: string; local: boolean }>(
        "knowledge/reference",
        "POST",
        { proof: hit.proof },
        signal.signal,
      );
      if (signal.signal.aborted) return;
      const ref = {
        id: source.id,
        rev: source.rev,
        anchor: source.anchor,
        name: source.name,
      };
      if (change && h.fresh(source.project || undefined) === false) return;
      h.close();
      if (!attach) h.show({ ...ref, source: true });
      else {
        if (local || source.local) h.setLocal(true);
        h.attach(ref);
      }
    } catch (e) {
      if (signal.signal.aborted) return;
      setOut(undefined);
      setError(e);
      await refresh();
    } finally {
      wait(false);
      controller.current = null;
    }
  }
  async function start(operation: "query" | "rebuild", confirmed?: Obj) {
    if (busy || controller.current || !data) return;
    const rebuilding = operation === "rebuild";
    const body = {
      collection: o.id,
      collectionRev: data.rev,
      files,
      chat: sameArea ? h.cid : undefined,
      project: data.project || undefined,
      local,
      query: rebuilding ? "" : query,
      match: rebuilding ? "any" : match,
      semantic,
      rerank: rebuilding ? false : rerank,
      targets,
    };
    const signal = new AbortController();
    controller.current = signal;
    setOut(undefined);
    setPlan(undefined);
    setError(undefined);
    wait(true);
    try {
      if ((body.semantic || body.rerank) && !confirmed) {
        const result = await call<Obj>(
          "knowledge/preview/" + operation,
          "POST",
          body,
          signal.signal,
        );
        if (signal.signal.aborted) return;
        if (!rebuilding && !result.candidates) setOut({ key, items: [] });
        else setPlan({ ...result, key });
        return;
      }
      const result = await call(
        "knowledge/" + operation,
        "POST",
        { ...body, approval: confirmed?.approval, consent: !!confirmed },
        signal.signal,
      );
      if (signal.signal.aborted) return;
      if (rebuilding) {
        await refresh();
        good(
          t("Index aktualisiert", "Index updated") +
            " · " +
            result.sections +
            " " +
            t("Abschnitte", "sections"),
        );
      } else setOut({ key, items: result });
    } catch (e) {
      if (!signal.signal.aborted) {
        setError(e);
        await refresh();
      }
    } finally {
      wait(false);
      controller.current = null;
    }
  }
  if (status.error)
    return <Issue error={status.error} retry={status.refetch} />;
  if (!data) return <Busy />;
  return (
    <div className="knowledge stack">
      <div className="spread wrap">
        <strong>
          {access(data.scope)} · v{data.rev}
        </strong>
        <Action disabled={busy} onRun={refresh}>
          <RefreshCw />
          {t("Aktualisieren", "Refresh")}
        </Action>
      </div>
      <small>
        {t(
          "Nur für dich freigegebene Quellen. Die Volltextsuche läuft auf diesem Server. Neue Suchanfragen verwenden standardmäßig den letzten gespeicherten Stand.",
          "Only sources available to your account. Full-text search runs on this server. Queries use the latest saved versions by default.",
        )}
      </small>
      {sources.length === 0 ? (
        <>
          <p>{t("Keine nutzbaren Quellen.", "No available sources.")}</p>
          {!!Object.keys(versions).length && (
            <button onClick={() => setVersion({})}>
              {t("Alle aktuellen", "All current")}
            </button>
          )}
        </>
      ) : (
        <>
          <details
            className="expand"
            open={expanded}
            onToggle={(e) => expand(e.currentTarget.open)}
          >
            <summary>
              {t("Quellen und Index", "Sources and index")} · {active.length} /{" "}
              {sources.length}
            </summary>
            <div className="row wrap">
              <button
                disabled={busy}
                onClick={() => {
                  choose(null);
                  setVersion({});
                  setFilter("");
                }}
              >
                {t("Alle aktuellen", "All current")}
              </button>
              {sources.some((f) => f.pinned && f.rev !== f.pinned) && (
                <button
                  disabled={busy}
                  onClick={() => {
                    setVersion(
                      Object.fromEntries(
                        sources
                          .filter((f) => f.pinned && f.pinned !== f.rev)
                          .map((f) => [f.id, f.pinned]),
                      ),
                    );
                  }}
                >
                  {t("Stand bei Aufnahme", "Versions when added")}
                </button>
              )}
              <button disabled={busy} onClick={() => choose([])}>
                {t("Auswahl leeren", "Clear selection")}
              </button>
            </div>
            {sources.length > 1 && (
              <div className="knowledgeFilter">
                <Field
                  label={t(
                    "Quellen nach Dateiname filtern",
                    "Filter source names",
                  )}
                >
                  <input
                    type="search"
                    disabled={busy}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={t(
                      "Dateiname oder Endung",
                      "File name or extension",
                    )}
                  />
                </Field>
                {!!filter && (
                  <button
                    disabled={busy || !shown.length}
                    onClick={() => choose(shown.map((f) => f.id))}
                  >
                    {t("Nur angezeigte wählen", "Select visible only")} ·{" "}
                    {shown.length}
                  </button>
                )}
              </div>
            )}
            {shown.map((f) => (
              <section className="knowledgeSource" key={f.id}>
                <CheckBox
                  disabled={busy}
                  label={<strong>{f.name}</strong>}
                  value={active.some((x) => x.id === f.id)}
                  onChange={(v) => toggle(f.id, v)}
                />
                <div className="row wrap">
                  <small>
                    {access(f.scope)}
                    {f.local ? " · " + t("Nur lokal", "Local only") : ""}
                  </small>
                  <select
                    aria-label={t("Version von ", "Version of ") + f.name}
                    disabled={busy}
                    value={f.selected}
                    onChange={(e) => {
                      const next = { ...versions };
                      const rev = Number(e.target.value);
                      if (rev === f.rev) delete next[f.id];
                      else next[f.id] = rev;
                      setVersion(next);
                    }}
                  >
                    {f.history.map((v: Obj) => (
                      <option value={v.rev} key={v.rev}>
                        v{v.rev} · {date(v.created)} ·{" "}
                        {v.rev === f.rev
                          ? t("Aktuell", "Current")
                          : t("Historisch", "Historical")}
                      </option>
                    ))}
                  </select>
                  {f.pinned && f.pinned !== f.rev && (
                    <small>
                      {t("Aufgenommen als", "Added at")} v{f.pinned}
                    </small>
                  )}
                </div>
                {!f.readable && (
                  <p>
                    {t(
                      "Kein lesbarer Text. Bei Scans zuerst Texterkennung durchführen.",
                      "No readable text. Run OCR on scans first.",
                    )}
                  </p>
                )}
                <div className="spread">
                  <div>
                    <small>
                      {t("Volltext", "Full text")} · {state(f.lexical)}
                    </small>
                    <small>
                      {t("Vektoren", "Vectors")} · {state(f.semantic)}
                    </small>
                  </div>
                  {(f.lexical.created || f.semantic.created) && (
                    <Icon
                      disabled={busy}
                      label={
                        t("Meinen Index entfernen", "Remove my index") +
                        " · " +
                        f.name
                      }
                      onClick={async () => {
                        if (
                          !confirm(
                            t(
                              "Eigene gespeicherte Indexdaten aller Fassungen dieser Datei entfernen?",
                              "Clear your index data for all versions of this file?",
                            ),
                          )
                        )
                          return;
                        try {
                          await del("knowledge/index/" + f.id);
                          setOut(undefined);
                          setPlan(undefined);
                          await refresh();
                        } catch (e) {
                          setError(e);
                        }
                      }}
                    >
                      <Trash2 />
                    </Icon>
                  )}
                </div>
              </section>
            ))}
          </details>
          {!!historic && (
            <small role="status">
              {t(
                "Historische Fassungen ausgewählt",
                "Historical versions selected",
              )}{" "}
              · {historic} / {files.length}
            </small>
          )}
          <div className="knowledgeSearch">
            <Field label={t("Suchbegriffe", "Search terms")}>
              <input
                disabled={busy}
                value={query}
                maxLength={500}
                onChange={(e) => ask(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.nativeEvent.isComposing &&
                    !busy &&
                    !h.temp &&
                    query.trim() &&
                    files.length &&
                    !blocked
                  ) {
                    e.preventDefault();
                    void start("query");
                  }
                }}
                placeholder={t(
                  "Wort oder Satz eingeben",
                  "Enter a word or phrase",
                )}
              />
            </Field>
            <Field label={t("Suchmodus", "Match mode")}>
              <select
                disabled={busy}
                value={match}
                onChange={(e) => setMatch(e.target.value as Mode)}
              >
                {Object.entries(modes()).map(([id, name]) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {match !== "any" && (
            <small>
              {match === "all"
                ? t(
                    "Alle Wörter müssen in einem Abschnitt vorkommen. Überschriften und Tabellenköpfe zählen mit.",
                    "All words must occur in a passage, including its headings or table labels.",
                  )
                : t(
                    "Die Wortfolge muss zusammenhängend im Text oder in der Überschrift stehen. Groß- und Kleinschreibung spielt keine Rolle.",
                    "The full phrase must occur in the passage or its heading. Letter case is ignored.",
                  )}
            </small>
          )}
          {targets.embedding && (
            <CheckBox
              disabled={busy}
              label={"Embeddings · " + targets.embedding.model}
              value={semantic}
              onChange={sem}
            />
          )}
          {targets.rerank && (
            <CheckBox
              disabled={busy}
              label={
                t("Neusortierung", "Reranking") + " · " + targets.rerank.model
              }
              value={rerank}
              onChange={rank}
            />
          )}
          {blocked && (
            <small>
              {t(
                "Nur lokal. Externe Dienste abwählen.",
                "Local only. Deselect external services.",
              )}
            </small>
          )}
          {h.temp && (
            <small>
              {t(
                "Zum Prüfen ein dauerhaftes Gespräch öffnen.",
                "Open a regular conversation to run a check.",
              )}
            </small>
          )}
          <div className="row wrap">
            <Action
              className="primary"
              disabled={
                busy || h.temp || !query.trim() || !files.length || blocked
              }
              onRun={() => start("query")}
            >
              <Search />
              {t("Testabfrage", "Test query")}
            </Action>
            <Action
              disabled={
                busy ||
                h.temp ||
                !files.length ||
                !!(semantic && local && targets.embedding?.external)
              }
              onRun={() => start("rebuild")}
            >
              <Database />
              {semantic
                ? t("Vektorindex vorbereiten", "Prepare vector index")
                : t("Volltextindex aufbauen", "Build full-text index")}
            </Action>
            {busy && (
              <button onClick={() => controller.current?.abort()}>
                {t("Abbrechen", "Cancel")}
              </button>
            )}
          </div>
          {plan && (
            <Review
              plan={plan}
              busy={busy}
              cancel={() => setPlan(undefined)}
              accept={() => start(plan.operation, plan)}
            />
          )}
          {error != null && <Issue error={error} />}
          {results && !results.length && (
            <p role="status">{t("Keine Fundstellen", "No matches")}</p>
          )}
          {results?.map((hit, i) => (
            <section className="knowledgeHit" key={i}>
              <strong>
                {hit.name} · v{hit.rev} · {hit.location || hit.anchor}
              </strong>
              <small>
                {hit.historical
                  ? t("Historisch", "Historical")
                  : t("Aktuell", "Current")}
                {hit.ocr ? " · OCR" : ""}
                {" · " + method(hit)}
                {hit.rank != null
                  ? " · " +
                    t("Neusortierung", "Rerank") +
                    " " +
                    hit.rank.toLocaleString(region, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
                  : ""}
              </small>
              {hit.section && <p>{hit.section}</p>}
              <p>{hit.text}</p>
              <div className="row wrap">
                <button disabled={busy} onClick={() => void useHit(hit, false)}>
                  <FileText />
                  {t("Fundstelle öffnen", "Open passage")}
                </button>
                <button disabled={busy} onClick={() => void useHit(hit, true)}>
                  <Paperclip />
                  {t("Im Chat verwenden", "Use in chat")}
                </button>
              </div>
            </section>
          ))}
          <div ref={end} />
        </>
      )}
    </div>
  );
}

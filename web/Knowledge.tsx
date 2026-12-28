import { useEffect, useRef, useState } from "react";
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
  t,
  useData,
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
    : Number(n.toFixed(7)) + " EUR";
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
          {t("Frage", "Question")} · {plan.query}
        </p>
      )}
      <p>
        {plan.files.map((file: Obj) => file.name + " v" + file.rev).join(", ")}
      </p>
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
  const status = useData<Obj>("knowledge/collections/" + o.id, 12000);
  const [query, ask] = useState(""),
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
  const data = status.data;
  const sources: Obj[] = data?.items || [];
  const active = sources.filter(
    (f) => selected === null || selected.includes(f.id),
  );
  const files = active.map((f) => ({ id: f.id, rev: versions[f.id] || f.rev }));
  const local = !!(h.local || data?.local || active.some((f) => f.local));
  const targets = {
    embedding: h.catalog.services.embedding,
    rerank: h.catalog.services.rerank,
  };
  const key = JSON.stringify([
    data?.rev,
    files,
    active.map((x) => x.rev),
    query,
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
  async function start(operation: "query" | "rebuild", confirmed?: Obj) {
    if (busy || !data) return;
    const rebuilding = operation === "rebuild";
    const body = {
      collection: o.id,
      collectionRev: data.rev,
      files,
      chat: h.cid,
      project: h.project?.id,
      local,
      query: rebuilding ? "" : query,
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
        setPlan({ ...result, key });
        return;
      }
      const result = await call(
        "knowledge/" + operation,
        "POST",
        { ...body, approval: confirmed?.approval, consent: !!confirmed },
        signal.signal,
      );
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
      if (!signal.signal.aborted) setError(e);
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
        <p>{t("Keine nutzbaren Quellen.", "No available sources.")}</p>
      ) : (
        <>
          <details className="expand">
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
                }}
              >
                {t("Alle aktuellen", "All current")}
              </button>
              <button disabled={busy} onClick={() => choose([])}>
                {t("Auswahl leeren", "Clear selection")}
              </button>
            </div>
            {sources.map((f) => (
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
                    value={versions[f.id] || f.rev}
                    onChange={(e) =>
                      setVersion({
                        ...versions,
                        [f.id]: Number(e.target.value),
                      })
                    }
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
          <Field label={t("Suchbegriffe", "Search terms")}>
            <input
              disabled={busy}
              value={query}
              maxLength={500}
              onChange={(e) => ask(e.target.value)}
              placeholder={t(
                "Wort oder Satz eingeben",
                "Enter a word or phrase",
              )}
            />
          </Field>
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
                {hit.name} · v{hit.rev} · {hit.anchor}
              </strong>
              <small>
                {hit.historical
                  ? t("Historisch", "Historical")
                  : t("Aktuell", "Current")}
                {hit.ocr ? " · OCR" : ""}
                {hit.rank != null
                  ? " · " +
                    t("Neusortierung", "Rerank") +
                    " " +
                    hit.rank.toFixed(3)
                  : ""}
              </small>
              {hit.section && <p>{hit.section}</p>}
              <p>{hit.text}</p>
              <div className="row wrap">
                <button onClick={() => h.show(hit as Ref)}>
                  <FileText />
                  {t("Fundstelle öffnen", "Open passage")}
                </button>
                <button
                  onClick={() =>
                    h.attach({
                      id: hit.id,
                      name: hit.name,
                      rev: hit.rev,
                      anchor: hit.anchor,
                    })
                  }
                >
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

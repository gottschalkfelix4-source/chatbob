import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { call, date, t, type Obj } from "./api";
import { useHub } from "./state";
import { Action, Field, Issue } from "./ui";

// An empty query requests scoped source names only. Full connector responses
// never enter the research dialog or a global query cache.
export default function ToolsSources({
  select,
  waiting,
}: {
  select: (id: string) => void;
  waiting: (on: boolean) => void;
}) {
  const h = useHub();
  const project = h.project?.id || h.chat?.project || null;
  const [results, set] = useState<Obj[]>([]);
  const [canSearch, indexed] = useState(false);
  const [text, change] = useState("");
  const [applied, query] = useState("");
  const [selection, pick] = useState<Obj>();
  const [error, setError] = useState<Error>();
  const active = useRef<AbortController | null>(null);
  async function load(value: string, inspect = "") {
    active.current?.abort();
    const ctrl = new AbortController();
    active.current = ctrl;
    setError(undefined);
    pick(undefined);
    select("");
    if (inspect) waiting(true);
    try {
      const data = await call<Obj[]>(
        "tool-sources",
        "POST",
        { project, chat: h.cid, query: value, inspect },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      if (inspect) {
        if (data[0]?.id !== inspect)
          throw Error(
            t("Auszug nicht mehr verfügbar.", "Excerpt unavailable."),
          );
        pick(data[0]);
        select(inspect);
      } else {
        set(data);
        query(value);
        if (!value) indexed(data.some((x) => x.indexed));
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e as Error);
    } finally {
      if (!ctrl.signal.aborted) waiting(false);
    }
  }
  useEffect(() => {
    void load("");
    return () => active.current?.abort();
  }, [project, h.cid]);
  if (!results.length && !canSearch && !error) return null;
  return (
    <section className="stack tight">
      {canSearch && (
        <>
          <Field
            label={t(
              "Eigene Konnektorergebnisse durchsuchen",
              "Search personal connector results",
            )}
            hint={t(
              "Nur die lokalen Suchindizes. Die Eingabe geht an keinen Suchdienst.",
              "Only your local indexes. No terms are sent to a search provider.",
            )}
          >
            <input
              type="search"
              value={text}
              maxLength={160}
              onChange={(e) => change(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void load(text.trim());
                }
              }}
            />
          </Field>
          <div className="row wrap">
            <Action onRun={() => load(text.trim())}>
              <Search />
              {t("Lokal suchen", "Search locally")}
            </Action>
            {applied && (
              <Action
                onRun={() => {
                  change("");
                  return load("");
                }}
              >
                {t("Alle Ergebnisse", "All results")}
              </Action>
            )}
          </div>
        </>
      )}
      {error && <Issue error={error} />}
      {!results.length && !error && (
        <small>{t("Keine passende Fundstelle.", "No matching passage.")}</small>
      )}
      {results.length > 0 && (
        <Field
          label={t(
            "Zusätzlicher Lesezugriff aus einem Konnektor",
            "Add a connector result",
          )}
          hint={t(
            "Nur der gewählte Auszug geht an das Modell. Es wird kein neues Werkzeug ausgeführt.",
            "Only the selected excerpt goes to the model. No tool is run.",
          )}
        >
          <select
            value={selection?.id || ""}
            onChange={(e) => {
              const id = e.target.value;
              if (!id) {
                select("");
                pick(undefined);
                return;
              }
              void load("", id);
            }}
          >
            <option value="">–</option>
            {results.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} · {date(x.created)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {selection && (
        <>
          <small>
            {t("Auszug bis", "Excerpt until")} {date(selection.expires)}
          </small>
          <pre className="connectorExcerpt">{selection.passage}</pre>
        </>
      )}
    </section>
  );
}

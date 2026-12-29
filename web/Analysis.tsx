import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Filter,
  Trash2,
  Upload,
} from "lucide-react";
import {
  type Obj,
  type Item,
  call,
  post,
  invalidate,
  useData,
  region,
  decimalMark,
  t,
  good,
  run,
} from "./api";
import { useHub } from "./state";
import { CsvDialog } from "./CsvImport";
import { Action, Busy, CheckBox, Empty, Field, Icon, Issue, Modal } from "./ui";
import "./analysis.css";

type Source = {
  id: string;
  rev: number;
  sheet: string;
  header: number;
  labels: boolean;
  decimal: string;
};
type Column = { id: string; label: string; type: string };
type Rule = { column: string; op: string; value: string };
type Point = { label: string; value: number; count: number };

const typeLabels = (): Obj => ({
  number: t("Zahl", "Number"),
  date: t("Datum", "Date"),
  text: t("Text", "Text"),
  boolean: t("Wahrheitswert", "Boolean"),
  mixed: t("Gemischt", "Mixed"),
  empty: t("Leer", "Empty"),
});
const stats = (): Obj => ({
  sum: t("Summe", "Sum"),
  avg: t("Mittelwert", "Mean"),
  median: "Median",
  min: "Minimum",
  max: "Maximum",
  count: t("Anzahl", "Count"),
});
const reasons = (): Obj => ({
  empty: t("Leere Zeilen", "Empty rows"),
  totals: t("Summenzeilen", "Summary rows"),
  duplicates: t("Dubletten", "Duplicates"),
  join: t("Ohne Zuordnung", "No match"),
  missing: t("Fehlendes Pflichtfeld", "Required field missing"),
  filtered: t("Filter", "Filter"),
  invalid: t("Ohne gültigen Messwert", "No valid measurement"),
});
function number(n: number) {
  return n.toLocaleString(region, { maximumSignificantDigits: 12 });
}
function source(file: Obj): Source {
  const options = file.options || file.meta?.options;
  return {
    id: file.id,
    rev: file.rev,
    sheet: "",
    header: 1,
    labels: options?.headers ?? true,
    decimal: options?.decimal || decimalMark(),
  };
}
function useProfile(input: Source | null) {
  const signature = JSON.stringify(input);
  const [state, set] = useState<{ key: string; info?: Obj; error?: unknown }>({
    key: "",
  });
  useEffect(() => {
    if (!input) return;
    const c = new AbortController();
    call<Obj>("analysis/inspect", "POST", input, c.signal)
      .then((info) => set({ key: signature, info }))
      .catch((error) => {
        if (!c.signal.aborted) set({ key: signature, error });
      });
    return () => c.abort();
  }, [signature]);
  return state.key === signature ? state : { key: "" };
}

function SelectColumn({
  label,
  columns,
  value,
  change,
  empty,
}: {
  label: string;
  columns: Column[];
  value: string;
  change: (value: string) => void;
  empty?: string;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => change(e.target.value)}>
        {empty && <option value="">{empty}</option>}
        {columns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.id === "result" ? t("Berechnet", "Calculated") : c.id} ·{" "}
            {c.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function Pick({
  title,
  files,
  input,
  change,
  profile,
}: {
  title: string;
  files: Obj[];
  input: Source;
  change: (s: Source) => void;
  profile: { info?: Obj; error?: unknown };
}) {
  const data = profile.info;
  return (
    <div className="stack tight analysisSource">
      <div className="analysisFields">
        <Field label={title}>
          <select
            value={input.id}
            onChange={(e) => {
              const f = files.find((v) => v.id === e.target.value);
              if (f) change(source(f));
            }}
          >
            {files.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} · v{f.id === input.id ? input.rev : f.rev}
              </option>
            ))}
          </select>
        </Field>
        {data && (
          <Field label={t("Blatt", "Worksheet")}>
            <select
              value={input.sheet || data.file.sheet}
              onChange={(e) => change({ ...input, sheet: e.target.value })}
            >
              {data.sheets.map((v: string) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t("Ab Zeile", "Start row")}>
          <input
            type="number"
            min={1}
            max={50000}
            value={input.header || ""}
            onChange={(e) =>
              change({ ...input, header: Number(e.target.value) })
            }
          />
        </Field>
        <Field label={t("Dezimalzeichen", "Decimal mark")}>
          <select
            value={input.decimal}
            onChange={(e) => change({ ...input, decimal: e.target.value })}
          >
            <option value=",">1.234,56</option>
            <option value=".">1,234.56</option>
          </select>
        </Field>
      </div>
      <CheckBox
        label={t(
          "Erste gewählte Zeile enthält Überschriften",
          "The first selected row contains headers",
        )}
        value={input.labels}
        onChange={(labels) => change({ ...input, labels })}
      />
      {profile.error ? (
        <>
          <Issue error={profile.error} />
          <button
            type="button"
            onClick={() =>
              change(source(files.find((f) => f.id === input.id) || input))
            }
          >
            {t("Auswahl zurücksetzen", "Reset selection")}
          </button>
        </>
      ) : !data ? (
        <Busy />
      ) : (
        <>
          {data.file.currentRev !== input.rev && (
            <p className="caption">
              {t("Ältere Version gewählt.", "Older version selected.")}{" "}
              <button
                onClick={() =>
                  change(source({ ...input, rev: data.file.currentRev }))
                }
              >
                {t("Aktuelle Version öffnen", "Use latest version")}
              </button>
            </p>
          )}
          <details className="expand">
            <summary>
              {data.rows} {t("Zeilen", "rows")} · {data.columns.length}{" "}
              {t("Spalten untersuchen", "columns to inspect")}
            </summary>
            <p className="caption">
              {t(
                "Die Typen werden aus den Werten abgeleitet. Spalten mit Zahlen und Text sind gemischt. Führende Nullen bleiben im Text erhalten.",
                "Types are inferred from values. Columns with text and numbers are mixed. Leading zeros are retained in text.",
              )}
            </p>
            <div
              className="analysisScroll"
              tabIndex={0}
              role="region"
              aria-label={t("Spaltenprofil", "Column profile")}
            >
              <table>
                <thead>
                  <tr>
                    {[
                      t("Spalte", "Column"),
                      t("Datentyp", "Data type"),
                      t("Leer", "Missing"),
                      t("Verschieden", "Distinct"),
                      t("Beispiele", "Examples"),
                    ].map((x) => (
                      <th key={x} scope="col">
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.columns.map((c: Obj) => (
                    <tr key={c.id}>
                      <th scope="row">
                        {c.id} · {c.label}
                      </th>
                      <td>
                        {typeLabels()[c.type]}
                        {c.type === "mixed" && (
                          <small>
                            {Object.entries(c.counts)
                              .map(([k, v]) => typeLabels()[k] + " " + v)
                              .join(", ")}
                          </small>
                        )}
                      </td>
                      <td>{c.missing}</td>
                      <td>{c.unique}</td>
                      <td>{c.examples.join(" · ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {data.warnings.map((w: string) => (
            <p key={w} className="caption">
              {w}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

function Chart({
  data,
  kind,
  inspect,
}: {
  data: Obj;
  kind: string;
  inspect: (point: number) => void;
}) {
  const points = data.groups as Point[];
  const [start, move] = useState(0),
    [index, pick] = useState(0);
  if (!points.length)
    return (
      <p role="status">
        {t(
          "Keine passenden Messwerte. Prüfe Filter, Dezimalzeichen und Berechnung.",
          "No matching values. Check filters, decimal mark and calculation.",
        )}
      </p>
    );
  const limit = kind === "pie" ? points.length : 12;
  const shown = points.slice(start, start + limit);
  const current = points[index] || shown[0];
  const lo = Math.min(0, ...points.map((x) => x.value)),
    hi = Math.max(0, ...points.map((x) => x.value));
  const total = points.reduce((s, x) => s + x.value, 0);
  const y = (n: number) => 16 + 172 * (1 - (n - lo) / (hi - lo || 1)),
    x = (i: number) => 30 + (i + 0.5) * (492 / shown.length);
  const step = (delta: number) => {
    const next = Math.max(0, start + delta * limit);
    move(next);
    pick(next);
  };
  function drill(i: number) {
    pick(start + i);
    inspect(start + i);
  }
  function props(point: Point, i: number) {
    return {
      tabIndex: 0,
      role: "button",
      "aria-label": point.label + " · " + number(point.value),
      "aria-pressed": index === start + i,
      onClick: () => drill(i),
      onMouseEnter: () => pick(start + i),
      onFocus: () => pick(start + i),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          drill(i);
        }
      },
    };
  }
  return (
    <div className="analysisPlot">
      <div>
        <svg role="group" aria-label={data.measure} viewBox="0 0 550 226">
          {kind === "pie" ? (
            shown.map((p, i) => {
              const prev = shown.slice(0, i).reduce((s, x) => s + x.value, 0);
              return (
                <circle
                  key={i}
                  {...props(p, i)}
                  cx={275}
                  cy={112}
                  r={76}
                  pathLength={100}
                  fill="none"
                  stroke={"hsl(" + ((185 + i * 73) % 360) + " 55% 40%)"}
                  strokeWidth={index === i ? 54 : 42}
                  strokeDasharray={
                    (100 * p.value) / total +
                    " " +
                    (100 - (100 * p.value) / total)
                  }
                  strokeDashoffset={(-100 * prev) / total}
                  transform="rotate(-90 275 112)"
                />
              );
            })
          ) : (
            <>
              <line x1="20" x2="530" y1={y(0)} y2={y(0)} stroke="var(--edge)" />
              {kind === "line" && (
                <polyline
                  points={shown
                    .map((p, i) => x(i) + "," + y(p.value))
                    .join(" ")}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.5"
                />
              )}
              {shown.map((p, i) => (
                <g key={i} {...props(p, i)}>
                  <rect
                    x={x(i) - 230 / shown.length}
                    width={460 / shown.length}
                    y={5}
                    height={215}
                    fill="transparent"
                  />
                  {kind === "line" ? (
                    <circle
                      cx={x(i)}
                      cy={y(p.value)}
                      r={index === start + i ? 8 : 5}
                      fill={
                        index === start + i ? "var(--accent)" : "var(--icon)"
                      }
                    />
                  ) : (
                    <rect
                      x={x(i) - Math.min(25, 160 / shown.length)}
                      width={Math.min(50, 320 / shown.length)}
                      y={Math.min(y(0), y(p.value))}
                      height={Math.max(1, Math.abs(y(p.value) - y(0)))}
                      fill={
                        index === start + i ? "var(--accent)" : "var(--icon)"
                      }
                    />
                  )}
                  <text
                    x={x(i)}
                    y={214}
                    textAnchor="middle"
                    fill="var(--ink)"
                    fontSize={16}
                  >
                    {start + i + 1}
                  </text>
                </g>
              ))}
            </>
          )}
        </svg>
        <p className="analysisPoint" aria-live="polite">
          <strong>
            {index + 1}. {current.label}
          </strong>{" "}
          · {number(current.value)}
          {kind === "pie"
            ? " (" +
              number(Math.round((1000 * current.value) / total) / 10) +
              " %)"
            : ""}
        </p>
        <button onClick={() => inspect(index)}>
          {t("Einzelwerte prüfen", "Inspect values")} · {current.count}
        </button>
      </div>
      <div className="stack tight">
        <div
          className="analysisScroll"
          tabIndex={0}
          role="region"
          aria-label={t("Diagrammdaten", "Chart data")}
        >
          <table>
            <caption>{t("Datenpunkte", "Data points")}</caption>
            <thead>
              <tr>
                <th scope="col">{data.group}</th>
                <th scope="col">{t("Wert", "Value")}</th>
                <th scope="col">{t("Zeilen", "Rows")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p, i) => (
                <tr key={i} className={index === start + i ? "chosen" : ""}>
                  <th scope="row">
                    <button onClick={() => drill(i)}>
                      {start + i + 1}. {p.label}
                    </button>
                  </th>
                  <td>{number(p.value)}</td>
                  <td>{p.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {points.length > limit && (
          <div className="spread">
            <Icon
              label={t("Zurück", "Previous")}
              disabled={!start}
              onClick={() => step(-1)}
            >
              <ChevronLeft />
            </Icon>
            <small>
              {start + 1}–{start + shown.length} / {points.length}
            </small>
            <Icon
              label={t("Weiter", "Next")}
              disabled={start + limit >= points.length}
              onClick={() => step(1)}
            >
              <ChevronRight />
            </Icon>
          </div>
        )}
      </div>
    </div>
  );
}

function DrillDown({
  data,
  plan,
  point,
  close,
}: {
  data: Obj;
  plan: Obj;
  point: number | null;
  close: () => void;
}) {
  const h = useHub();
  const [offset, move] = useState(0);
  const [reason, filter] = useState("");
  const [state, set] = useState<{ key: string; page?: Obj; error?: unknown }>({
    key: "",
  });
  const title = useRef<HTMLHeadingElement>(null);
  const key = JSON.stringify([data.signature, point, offset, reason]);
  const group: Point | undefined =
    point === null ? undefined : data.groups[point];
  const page = state.key === key ? state.page : undefined;
  const name = group
    ? t("Einzelwerte", "Individual values")
    : t("Ausgeschlossene Zeilen", "Excluded rows");
  useEffect(() => {
    const c = new AbortController();
    call<Obj>(
      "analysis/details",
      "POST",
      { plan, signature: data.signature, point, offset, reason },
      c.signal,
    )
      .then((page) => {
        if (!c.signal.aborted) set({ key, page });
      })
      .catch((error) => {
        if (!c.signal.aborted) set({ key, error });
      });
    return () => c.abort();
  }, [key]);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "nearest" });
  }, [point, data.signature]);

  function location(row: Obj, right = false) {
    const file = data.files[Number(right)];
    const line = right ? row.right : row.row;
    if (!line) return "–";
    const prefix = right ? "R." : "";
    const relevant = row.column || plan.metric;
    const candidates = [
      relevant,
      ...(relevant === "result"
        ? [plan.calculation?.left, plan.calculation?.right]
        : []),
      plan.group,
      plan.join?.[right ? "right" : "left"] &&
        prefix + plan.join[right ? "right" : "left"],
    ];
    const id =
      candidates.find((c) =>
        right ? /^R\.[A-Z]+$/.test(c) : /^[A-Z]+$/.test(c),
      ) || "A";
    const coord = id.replace(/^R\./, "") + line;
    const anchor = file.sheet + "!" + coord;
    const label = file.name + " · v" + file.rev + " · " + anchor;
    if (!file.canView)
      return (
        <span
          title={t("Keine Ansichtsberechtigung", "View permission required")}
        >
          {coord}
        </span>
      );
    return (
      <button
        aria-label={label}
        title={label}
        onClick={() => {
          h.close();
          h.show({
            name: file.name,
            id: file.id,
            rev: file.rev,
            source: true,
            anchor,
          });
        }}
      >
        {coord}
      </button>
    );
  }

  return (
    <section className="analysisDrill stack tight" aria-label={name}>
      <div className="spread wrap">
        <h4 ref={title} tabIndex={-1}>
          {name}
          {group ? " · " + group.label + " · " + number(group.value) : ""}
        </h4>
        <button onClick={close}>
          {t("Details schließen", "Close details")}
        </button>
      </div>
      {group ? (
        <small>
          {data.measure} · {group.count}{" "}
          {t("Zeilen im Diagrammpunkt", "rows in this chart point")}
        </small>
      ) : (
        <Field label={t("Ausschlussgrund", "Exclusion reason")}>
          <select
            value={reason}
            onChange={(e) => {
              filter(e.target.value);
              move(0);
            }}
          >
            <option value="">
              {t("Alle Gründe", "All reasons")} ({data.counts.excluded})
            </option>
            {Object.entries(reasons()).map(([k, v]) =>
              data.counts[k] ? (
                <option value={k} key={k}>
                  {v} ({data.counts[k]})
                </option>
              ) : null,
            )}
          </select>
        </Field>
      )}
      <small>
        {t(
          "Eine Zelladresse öffnet die gespeicherte Quelle. Die Analyse schließt sich dabei. Lange Texte erscheinen hier gekürzt.",
          "A cell address opens the saved source and closes this analysis. Long text is truncated here.",
        )}
      </small>
      {state.key === key && state.error ? (
        <Issue error={state.error} />
      ) : !page ? (
        <Busy />
      ) : (
        <>
          <div
            key={key}
            className="analysisScroll"
            tabIndex={0}
            role="region"
            aria-label={t("Belegzeilen", "Source rows")}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("Quelle", "Source")}</th>
                  {plan.join && (
                    <th scope="col">{t("Quelle 2", "Source 2")}</th>
                  )}
                  <th scope="col">
                    {group ? t("Einzelwert", "Value") : t("Grund", "Reason")}
                  </th>
                  {data.columns.map((c: Column) => (
                    <th key={c.id} scope="col">
                      {c.id} · {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.rows.map((r: Obj) => (
                  <tr key={r.row}>
                    <th scope="row">{location(r)}</th>
                    {plan.join && <td>{location(r, true)}</td>}
                    <td>
                      {group
                        ? number(r.measure)
                        : reasons()[r.reason] +
                          (r.column ? " · " + r.column : "")}
                    </td>
                    {r.values.map((v: string, i: number) => (
                      <td
                        key={i}
                        className={
                          data.columns[i].id === (r.column || plan.metric)
                            ? "inFocus"
                            : ""
                        }
                      >
                        {v || "–"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="spread">
            <button disabled={!offset} onClick={() => move(offset - page.page)}>
              {t("Zurück", "Previous")}
            </button>
            <small role="status">
              {offset + 1}–{offset + page.rows.length} / {page.count}
            </small>
            <button
              disabled={offset + page.page >= page.count}
              onClick={() => move(offset + page.page)}
            >
              {t("Weiter", "Next")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Result({
  data,
  plan,
  offset,
}: {
  data: Obj;
  plan: Obj;
  offset: (v: number) => Promise<void>;
}) {
  const h = useHub(),
    title = useRef<HTMLHeadingElement>(null);
  const [name, change] = useState(
    t("Auswertung", "Analysis") +
      " " +
      data.files[0].name.replace(/\.[^.]+$/, ""),
  );
  const n = data.counts;
  const [detail, inspect] = useState<number | null>();
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "nearest" });
  }, [data.signature]);
  async function save(format: string) {
    const f = await post<Item>("analysis/save", {
      name,
      format,
      plan,
      signature: data.signature,
    });
    await invalidate("items", "analysis", "files");
    h.close();
    h.show(f);
    good(t("Neue Datei gespeichert", "New file saved"));
  }
  return (
    <div className="stack analysisResults">
      <div className="analysisHeadline">
        <h3 ref={title} tabIndex={-1}>
          {data.measure}
        </h3>
        <strong>{data.total == null ? "–" : number(data.total)}</strong>
      </div>
      <p role="status">
        {n.used} / {n.input} {t("Zeilen ausgewertet", "rows used")} ·{" "}
        {n.excluded} {t("ausgeschlossen", "excluded")} · {data.groups.length}{" "}
        {t("Gruppen", "groups")}
      </p>
      {n.calculationErrors > 0 && (
        <Issue
          error={
            n.calculationErrors +
            " " +
            t(
              "Rechnungen ohne Ergebnis. Zahlen und Division durch null prüfen.",
              "calculations could not be completed. Check values and division by zero.",
            )
          }
        />
      )}
      <Chart data={data} kind={plan.chart} inspect={inspect} />
      {n.excluded > 0 && (
        <div className="row wrap">
          <button onClick={() => inspect(null)}>
            {t("Ausschlüsse prüfen", "Review exclusions")} · {n.excluded}
          </button>
        </div>
      )}
      {detail !== undefined && (
        <DrillDown
          key={detail ?? "excluded"}
          data={data}
          plan={plan}
          point={detail}
          close={() => inspect(undefined)}
        />
      )}
      <details className="expand">
        <summary>
          {t("Berechnungsweg und Ausschlüsse", "Calculation and exclusions")}
        </summary>
        <ol>
          {data.trace.map((step: string, i: number) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
        {plan.join && (
          <p>
            {n.matched || 0} {t("zugeordnet", "matched")} · {n.unmatched || 0}{" "}
            {t("ohne Treffer", "unmatched")}
          </p>
        )}
        {Object.entries(reasons()).map(([k, v]) =>
          n[k] ? (
            <p key={k}>
              {v} · {n[k]}
            </p>
          ) : null,
        )}
        {data.excluded.length > 0 && (
          <div
            className="analysisScroll"
            tabIndex={0}
            role="region"
            aria-label={t("Ausgeschlossene Zeilen", "Excluded rows")}
          >
            <table>
              <caption>
                {t("Erste ausgeschlossene Zeilen", "First excluded rows")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("Zeile", "Row")}</th>
                  <th scope="col">{t("Grund", "Reason")}</th>
                  <th scope="col">{t("Angabe", "Value")}</th>
                </tr>
              </thead>
              <tbody>
                {data.excluded.map((r: Obj) => (
                  <tr key={r.row}>
                    <th scope="row">{r.row}</th>
                    <td>{reasons()[r.reason]}</td>
                    <td>{r.value || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
      <details className="expand">
        <summary>
          {t("Bereinigte Daten", "Cleaned data")} · {n.cleaned}{" "}
          {t("Zeilen", "rows")}
        </summary>
        <p className="caption">
          {t(
            "Die Tabelle enthält auch Zeilen ohne gültigen Messwert. Sie fließen nicht in die Kennzahl ein. Die Vorschau kürzt lange Texte.",
            "The table retains rows without a valid metric. They are excluded from the aggregate. Long text is truncated in the preview.",
          )}
        </p>
        <div
          className="analysisScroll"
          tabIndex={0}
          role="region"
          aria-label={t("Datenvorschau", "Data preview")}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">{t("Zeile", "Row")}</th>
                {plan.join && <th scope="col">{t("Zeile 2", "Row 2")}</th>}
                {data.columns.map((c: Column) => (
                  <th key={c.id} scope="col">
                    {c.id} · {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r: Obj) => (
                <tr key={r.row}>
                  <th scope="row">{r.row}</th>
                  {plan.join && <td>{r.right || "–"}</td>}
                  {r.values.map((v: string, i: number) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {n.cleaned > data.page && (
          <div className="spread">
            <Action
              disabled={!data.offset}
              onRun={() => offset(data.offset - data.page)}
            >
              {t("Zurück", "Previous")}
            </Action>
            <small>
              {data.offset + 1}–{data.offset + data.rows.length} / {n.cleaned}
            </small>
            <Action
              disabled={data.offset + data.page >= n.cleaned}
              onRun={() => offset(data.offset + data.page)}
            >
              {t("Weiter", "Next")}
            </Action>
          </div>
        )}
      </details>
      {data.canSave ? (
        <>
          <Field
            label={t(
              "Ergebnis als neue Datei speichern",
              "Save results as a new file",
            )}
            hint={
              data.files[0].project
                ? t(
                    "Die neue Datei ist im selben Projekt sichtbar.",
                    "The new file will be visible in the same project.",
                  )
                : plan.temporary || data.files.some((x: Obj) => x.expires)
                  ? t(
                      "Das Ergebnis bleibt temporär.",
                      "The result remains temporary.",
                    )
                  : t(
                      "Die Quelldateien bleiben unverändert.",
                      "The source files remain unchanged.",
                    )
            }
          >
            <input
              value={name}
              maxLength={175}
              onChange={(e) => change(e.target.value)}
            />
          </Field>
          <div className="row wrap">
            <Action
              className="primary"
              disabled={!name.trim()}
              onRun={() => save("xlsx")}
            >
              <FileSpreadsheet />
              {t("Tabelle speichern", "Save spreadsheet")}
            </Action>
            <Action disabled={!name.trim()} onRun={() => save("docx")}>
              <FileText />
              {t("Bericht speichern", "Save report")}
            </Action>
          </div>
        </>
      ) : (
        n.cleaned > 0 && (
          <small>
            {t(
              "Zum Speichern benötigst du Upload, Export, Downloadrechte der Quellen und in Projekten das Bearbeitungsrecht.",
              "Saving requires upload, export and download rights on the sources, plus editing rights in projects.",
            )}
          </small>
        )
      )}
    </div>
  );
}

function Options({
  primary,
  secondary,
  a,
  b,
}: {
  primary: Source;
  secondary: Source | null;
  a: Obj;
  b?: Obj;
}) {
  const h = useHub();
  const base: Column[] = a.columns;
  const other: Column[] = b?.columns || [];
  const merged: Column[] = [
    ...base,
    ...other.map((c) => ({ ...c, id: "R." + c.id, label: "↳ " + c.label })),
  ];
  const numeric = base.filter((c) => c.type === "number");
  const measure =
    numeric.find((c) => /betrag|gesamt|total|amount|kosten/i.test(c.label)) ||
    numeric[0];
  const [left, setLeft] = useState(base[0].id),
    [right, setRight] = useState(other[0]?.id || ""),
    [how, join] = useState("left"),
    [fold, casefold] = useState(false);
  const [calc, change] = useState<Obj | null>(null);
  const [trim, strip] = useState(true),
    [unique, dedup] = useState(false),
    [excludeTotals, totals] = useState(true);
  const [dropMissing, drop] = useState<string[]>([]),
    [filters, setFilters] = useState<Rule[]>([]);
  const [group, selectGroup] = useState(
    base.find((c) => c.type === "text" || c.type === "date")?.id || "",
  );
  const [metric, selectMetric] = useState(measure?.id || ""),
    [aggregate, stat] = useState(measure ? "sum" : "count");
  const [order, sort] = useState("original"),
    [chart, plot] = useState("bar");
  const [state, set] = useState<{ data: Obj; key: string }>();
  const columns = calc
    ? [
        ...merged,
        {
          id: "result",
          label: calc.label || t("Berechnet", "Calculated"),
          type: "number",
        },
      ]
    : merged;
  const plan = {
    source: primary,
    join: secondary ? { source: secondary, left, right, how, fold } : null,
    calculation: calc,
    trim,
    unique,
    excludeTotals,
    dropMissing,
    filters,
    group,
    metric,
    aggregate,
    order,
    chart,
    local: h.local,
    temporary: h.temp,
  };
  const key = JSON.stringify(plan);
  async function calculate(offset = 0) {
    const data = await post<Obj>("analysis/run", { plan, offset });
    set({ key, data });
  }
  function setCalc(enabled: boolean) {
    if (enabled) {
      change({
        left: measure?.id || base[0].id,
        op: "*",
        right: numeric.find((c) => c.id !== measure?.id)?.id || "",
        constant: "1",
        label: t("Berechnet", "Calculated"),
      });
      selectMetric("result");
      stat("sum");
    } else {
      change(null);
      if (metric === "result") {
        selectMetric(measure?.id || "");
        if (!measure) stat("count");
      }
      if (group === "result") selectGroup("");
      setFilters(filters.filter((f) => f.column !== "result"));
      drop(dropMissing.filter((k) => k !== "result"));
    }
  }
  function filter(i: number, values: Partial<Rule>) {
    setFilters(filters.map((f, j) => (i === j ? { ...f, ...values } : f)));
  }
  return (
    <div className="stack">
      {secondary && (
        <>
          <div className="analysisFields">
            <SelectColumn
              label={t("Schlüssel links", "Left key")}
              columns={base}
              value={left}
              change={setLeft}
            />
            <SelectColumn
              label={t("Schlüssel rechts", "Right key")}
              columns={other}
              value={right}
              change={setRight}
            />
            <Field label={t("Verknüpfung", "Join")}>
              <select value={how} onChange={(e) => join(e.target.value)}>
                <option value="left">
                  {t("Alle linken Zeilen", "All left rows")}
                </option>
                <option value="inner">
                  {t("Nur Treffer", "Matches only")}
                </option>
              </select>
            </Field>
          </div>
          <CheckBox
            label={t(
              "Groß- und Kleinschreibung beim Verbinden ignorieren",
              "Ignore case when matching keys",
            )}
            value={fold}
            onChange={casefold}
          />
          <small>
            {t(
              "Jeder Schlüssel rechts darf nur einmal vorkommen. Leere Schlüssel werden nicht verbunden.",
              "Right-hand keys must be unique. Blank keys are never matched.",
            )}
          </small>
        </>
      )}
      <details className="expand">
        <summary>{t("Daten bereinigen", "Clean data")}</summary>
        <div className="stack tight">
          <CheckBox
            label={t("Leerzeichen am Rand entfernen", "Trim whitespace")}
            value={trim}
            onChange={strip}
          />
          <CheckBox
            label={t(
              "Identische Zeilen links nur einmal behalten",
              "Keep one copy of identical left rows",
            )}
            value={unique}
            onChange={dedup}
          />
          <CheckBox
            label={t(
              "Summenzeilen anhand der ersten Spalte ausschließen",
              "Exclude totals by first-column label",
            )}
            value={excludeTotals}
            onChange={totals}
          />
          <strong>
            {t(
              "Zeilen mit leeren Feldern entfernen",
              "Remove rows with blanks in",
            )}
          </strong>
          <div className="analysisChecks">
            {columns.map((c) => (
              <CheckBox
                key={c.id}
                label={c.id + " · " + c.label}
                value={dropMissing.includes(c.id)}
                onChange={(v) =>
                  drop(
                    v
                      ? [...dropMissing, c.id]
                      : dropMissing.filter((x) => x !== c.id),
                  )
                }
              />
            ))}
          </div>
        </div>
      </details>
      <div className="row wrap">
        <CheckBox
          label={t("Spalte berechnen", "Calculate a column")}
          value={!!calc}
          onChange={setCalc}
        />
        <button
          disabled={filters.length >= 6}
          onClick={() =>
            setFilters([
              ...filters,
              { column: metric || base[0].id, op: "present", value: "" },
            ])
          }
        >
          <Filter />
          {t("Filter hinzufügen", "Add filter")}
        </button>
      </div>
      {calc && (
        <div className="analysisFields">
          <SelectColumn
            label={t("Erster Wert", "Left value")}
            columns={merged}
            value={calc.left}
            change={(left) => change({ ...calc, left })}
          />
          <Field label={t("Operation", "Operator")}>
            <select
              value={calc.op}
              onChange={(e) => change({ ...calc, op: e.target.value })}
            >
              {["+", "-", "*", "/"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
          <SelectColumn
            label={t("Zweiter Wert", "Right value")}
            columns={merged}
            value={calc.right}
            change={(right) => change({ ...calc, right })}
            empty={t("Feste Zahl", "Constant")}
          />
          {!calc.right && (
            <Field label={t("Konstante", "Constant")}>
              <input
                value={calc.constant}
                onChange={(e) => change({ ...calc, constant: e.target.value })}
              />
            </Field>
          )}
          <Field label={t("Spaltenname", "Column name")}>
            <input
              maxLength={120}
              value={calc.label}
              onChange={(e) => change({ ...calc, label: e.target.value })}
            />
          </Field>
        </div>
      )}
      {filters.map((f, i) => (
        <div className="analysisRule" key={i}>
          <SelectColumn
            label={t("Filterspalte", "Filter column") + " " + (i + 1)}
            columns={columns}
            value={f.column}
            change={(column) => filter(i, { column })}
          />
          <Field label={t("Bedingung", "Condition")}>
            <select
              value={f.op}
              onChange={(e) => filter(i, { op: e.target.value, value: "" })}
            >
              {Object.entries({
                present: t("Befüllt", "Not blank"),
                empty: t("Leer", "Blank"),
                eq: "=",
                ne: "≠",
                contains: t("Enthält", "Contains"),
                lt: "<",
                le: "≤",
                gt: ">",
                ge: "≥",
              }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          {!["empty", "present"].includes(f.op) && (
            <Field label={t("Wert", "Value")}>
              <input
                maxLength={500}
                value={f.value}
                onChange={(e) => filter(i, { value: e.target.value })}
              />
            </Field>
          )}
          <Icon
            label={t("Filter entfernen", "Remove filter") + " " + (i + 1)}
            onClick={() => setFilters(filters.filter((_, j) => i !== j))}
          >
            <Trash2 />
          </Icon>
        </div>
      ))}
      <div className="analysisFields">
        <SelectColumn
          label={t("Gruppieren nach", "Group by")}
          columns={columns}
          value={group}
          change={selectGroup}
          empty={t("Keine Gruppierung", "No grouping")}
        />
        <Field label={t("Berechnung", "Aggregate")}>
          <select
            value={aggregate}
            onChange={(e) => {
              stat(e.target.value);
              if (!metric && e.target.value !== "count")
                selectMetric(measure?.id || base[0].id);
            }}
          >
            {Object.entries(stats()).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <SelectColumn
          label={t("Messwert", "Measure")}
          columns={columns}
          value={metric}
          change={selectMetric}
          empty={
            aggregate === "count" ? t("Alle Zeilen", "All rows") : undefined
          }
        />
        <Field label={t("Reihenfolge", "Order")}>
          <select value={order} onChange={(e) => sort(e.target.value)}>
            {Object.entries({
              original: t("Wie in der Quelle", "Source order"),
              label: t("Name", "Name"),
              asc: t("Wert aufsteigend", "Value ascending"),
              desc: t("Wert absteigend", "Value descending"),
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("Diagramm", "Chart")}>
          <select value={chart} onChange={(e) => plot(e.target.value)}>
            {Object.entries({
              bar: t("Säulen", "Columns"),
              line: t("Linie", "Line"),
              pie: t("Kreis", "Pie"),
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="spread wrap">
        <small>
          {t(
            "Lokal berechnet. Keine Übertragung an ein Modell.",
            "Computed locally. Nothing is sent to a model.",
          )}
        </small>
        <Action className="primary" onRun={() => calculate()}>
          <BarChart3 />
          {t("Auswerten", "Analyze")}
        </Action>
      </div>
      {state?.key === key && (
        <Result
          key={state.data.signature}
          data={state.data}
          plan={plan}
          offset={calculate}
        />
      )}
    </div>
  );
}

export default function Analysis({ d }: { d: Obj }) {
  const h = useHub();
  return (
    <ScopedAnalysis key={JSON.stringify([h.user.id, h.project?.id])} d={d} />
  );
}

function ScopedAnalysis({ d }: { d: Obj }) {
  const h = useHub();
  const files = useData<Obj[]>(
    "analysis/files" +
      (h.project ? "?project=" + encodeURIComponent(h.project.id) : ""),
  );
  const [choice, select] = useState<Source | null>(null),
    [second, join] = useState<Source | null>(null);
  const [csv, queue] = useState<File>();
  const input = useRef<HTMLInputElement>(null);
  const list = files.data || [];
  const missing =
    !choice && d.file && files.data && !list.some((f) => f.id === d.file.id);
  const main = missing
    ? null
    : choice ||
      (d.file && files.data
        ? source({ ...list.find((f) => f.id === d.file.id), ...d.file })
        : list.length
          ? source(list[0])
          : null);
  const a = useProfile(main),
    b = useProfile(second);
  const similar = list.filter((x) => x.project === a.info?.file.project);
  async function upload(f: File, options?: Obj) {
    const payload = new FormData();
    payload.append("file", f);
    if (options) payload.append("options", JSON.stringify(options));
    if (h.project) payload.append("project", h.project.id);
    payload.append("temporary", String(h.temp));
    payload.append("local", String(h.local));
    const item = await post<Obj>("files", payload);
    await invalidate("items", "analysis");
    select(source(item));
    join(null);
  }
  if (csv)
    return (
      <CsvDialog
        files={[csv]}
        accept={async (entries) => upload(csv, entries[0].options)}
        close={() => queue(undefined)}
      />
    );
  return (
    <Modal
      title={t("Tabellenanalyse", "Table analysis")}
      close={h.close}
      size="wide"
    >
      <div className="stack analysis">
        <div className="spread wrap">
          <small>
            {t(
              "Gespeicherte Daten aus XLSX, CSV oder TSV",
              "Saved data from XLSX, CSV or TSV",
            )}
          </small>
          {h.can("upload") && (
            <>
              <input
                type="file"
                accept=".xlsx,.csv,.tsv"
                hidden
                ref={input}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) {
                    if (/\.(csv|tsv)$/i.test(f.name)) queue(f);
                    else run(() => upload(f));
                  }
                }}
              />
              <button onClick={() => input.current?.click()}>
                <Upload />
                {t("Tabelle hochladen", "Upload table")}
              </button>
            </>
          )}
        </div>
        {files.error ? (
          <Issue error={files.error} retry={files.refetch} />
        ) : !files.data ? (
          <Busy />
        ) : missing ? (
          <Issue
            error={t(
              "Die gewählte Datei ist in diesem Arbeitsbereich nicht verfügbar.",
              "This file is unavailable in this workspace.",
            )}
          />
        ) : !main ? (
          <Empty
            icon={FileSpreadsheet}
            title={t(
              "Wähle eine Tabelle für die Analyse",
              "Select a table for analysis",
            )}
          />
        ) : (
          <>
            <Pick
              title={t("Quelldatei", "Source file")}
              files={list}
              input={main}
              change={(s) => {
                select(s);
                join(null);
              }}
              profile={a}
            />
            {a.info && (
              <CheckBox
                label={t(
                  "Mit einer zweiten Tabelle verbinden",
                  "Join another table",
                )}
                value={!!second}
                onChange={(v) =>
                  join(
                    v
                      ? source(similar.find((x) => x.id !== main.id) || main)
                      : null,
                  )
                }
              />
            )}
            {second && (
              <Pick
                title={t("Zweite Tabelle", "Second table")}
                files={similar}
                input={second}
                change={join}
                profile={b}
              />
            )}
            {a.info && (!second || b.info) && (
              <Options
                key={JSON.stringify([main, second])}
                primary={main}
                secondary={second}
                a={a.info}
                b={b.info}
              />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

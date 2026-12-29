import { useEffect, useMemo, useRef, useState } from "react";
import { ChartColumn } from "lucide-react";
import { call, download, region, t, type Obj } from "./api";
import { Busy, CheckBox, Field, Issue, Modal } from "./ui";
import { WorkbookChart } from "./WorkbookChart";
import "./csv-summary.css";

export type CsvSource = {
  id: string;
  rev: number;
  download: boolean;
  dirty: boolean;
};
type Selection = {
  file: CsvSource;
  sheet: Obj;
  headers: boolean;
  numberToColumn: (n: number) => string;
  rows: number[];
  range: [number, number, number, number];
  filtered: boolean;
};
type Series = "bar" | "line" | "pie";
type Point = { name: string; exact: string; count: number };

function initialColumns({ sheet, headers, range, numberToColumn }: Selection) {
  const [a, , c] = range;
  const cols = Array.from({ length: sheet.cols }, (_, i) =>
    numberToColumn(i + 1),
  );
  const selected = cols.slice(Math.min(a, c) - 1, Math.max(a, c));
  const numeric = new Set<string>();
  const groups = new Map<string, Set<string>>();
  const names: Record<string, string> = {};
  const counts = new Map<string, number>();
  for (const id of cols) {
    names[id] = headers
      ? String(sheet.cells[id + "1"]?.raw ?? "")
          .trim()
          .slice(0, 100)
      : "";
    groups.set(id, new Set());
  }
  for (const [key, cell] of Object.entries(sheet.cells) as [string, Obj][]) {
    const ref = /^([A-Z]+)(\d+)$/.exec(key);
    if (!ref || (headers && ref[2] === "1") || !String(cell.raw ?? "").trim())
      continue;
    const id = ref[1];
    if (cell.type === "n") numeric.add(id);
    const distinct = groups.get(id);
    if (distinct && distinct.size <= 40) distinct.add(String(cell.raw));
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const numbers = (id: string) => numeric.has(id);
  const metric = selected.find(numbers) || cols.find(numbers) || "";
  const suitable = (id: string) =>
    !numeric.has(id) && !!groups.get(id)?.size && groups.get(id)!.size <= 40;
  const repeated = (id: string) =>
    suitable(id) &&
    groups.get(id)!.size > 1 &&
    groups.get(id)!.size < (counts.get(id) || 0);
  const group =
    selected.find(repeated) ||
    cols.find(repeated) ||
    selected.find(suitable) ||
    cols.find(suitable) ||
    "";
  return { metric, group, cols, names };
}

// Supplying the integer part and the original fractional digits separately keeps
// 15+ digit totals intact in the text view, including locales with narrow spaces.
function localAmount(exact: string) {
  const [integer, fraction] = exact.split(".");
  const separator =
    new Intl.NumberFormat(region)
      .formatToParts(1.5)
      .find((x) => x.type === "decimal")?.value || ".";
  const leading =
    integer === "-0" ? "-0" : BigInt(integer).toLocaleString(region);
  return fraction ? leading + separator + fraction : leading;
}

function SummaryDialog(props: Selection & { close: () => void }) {
  const { file, sheet, headers, rows, range, filtered, close } = props;
  const [, b, , d] = range;
  const [initial] = useState(() => initialColumns(props));
  const [group, changeGroup] = useState(initial.group);
  const [metric, changeMetric] = useState(initial.metric);
  const [aggregate, changeAggregate] = useState(metric ? "sum" : "count");
  const [series, selectSeries] = useState<Series>("bar");
  const [marked, chooseMarked] = useState(b !== d);
  const [output, chooseOutput] = useState("summary");
  const [result, show] = useState<{
    key: string;
    data?: Obj;
    error?: unknown;
  }>();
  const [pending, wait] = useState("");
  const [problem, fail] = useState<unknown>();
  const active = useRef<AbortController | null>(null);
  const actual = useMemo(
    () =>
      rows.filter(
        (i) =>
          i > Number(headers) &&
          i <= sheet.rows &&
          (!marked || (i >= Math.min(b, d) && i <= Math.max(b, d))),
      ),
    [rows, headers, sheet.rows, marked, b, d],
  );
  const spec = {
    rev: file.rev,
    metric,
    aggregate,
    group,
    rows: filtered || marked ? actual : null,
  };
  const key = JSON.stringify(spec);
  const data = result?.key === key ? result.data : undefined;
  const endpoint = "files/" + file.id + "/csv/summary";
  const chart = series === "pie" && !data?.canPie ? "bar" : series;
  const actions: Record<string, string> = {
    sum: t("Summe", "Sum"),
    avg: t("Mittelwert", "Mean"),
    median: t("Median", "Median"),
    min: t("Minimum", "Minimum"),
    max: t("Maximum", "Maximum"),
    count: t("Anzahl", "Count"),
  };
  const skipped: Record<string, string> = {
    text: "Text",
    date: t("Datum", "Date"),
    boolean: t("Wahr/Falsch", "True/false"),
    empty: t("Leer", "Blank"),
  };
  const label = (id: string) =>
    id + (initial.names[id] ? " · " + initial.names[id] : "");
  const options = initial.cols.map((id) => (
    <option key={id} value={id}>
      {label(id)}
    </option>
  ));
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void call<Obj>(endpoint, "POST", JSON.parse(key), abort.signal)
        .then((data) => {
          if (!abort.signal.aborted) show({ data, key });
        })
        .catch((error: unknown) => {
          if (!abort.signal.aborted) show({ error, key });
        });
    }, 100);
    fail(undefined);
    return () => {
      clearTimeout(timer);
      abort.abort();
      active.current?.abort();
    };
  }, [endpoint, key]);
  async function save(format: string) {
    if (!data || pending) return;
    const abort = new AbortController();
    active.current = abort;
    wait(format);
    fail(undefined);
    try {
      const payload = await call<Blob>(
        endpoint,
        "POST",
        { ...spec, format, output, chart, ifMatch: data.proof },
        abort.signal,
        true,
      );
      if (!abort.signal.aborted)
        download(
          payload,
          (output === "summary"
            ? t("Auswertung", "Summary")
            : t("Datenzeilen", "Rows")) +
            "-v" +
            file.rev +
            "." +
            format,
        );
    } catch (error) {
      if (!abort.signal.aborted) fail(error);
    } finally {
      if (active.current === abort) {
        wait("");
        active.current = null;
      }
    }
  }
  return (
    <Modal
      title={t("Tabelle auswerten", "Summarize table")}
      close={close}
      size="csvSummaryDialog"
    >
      <div className="csvSummary">
        <div className="csvScope">
          <span>
            {filtered
              ? t("Gefiltert", "Filtered")
              : t("Datenzeilen", "Data rows")}{" "}
            · {actual.length.toLocaleString(region)} {t("von", "of")}{" "}
            {(sheet.rows - Number(headers)).toLocaleString(region)} · v
            {file.rev}
          </span>
          {b !== d && (
            <CheckBox
              value={marked}
              onChange={chooseMarked}
              label={
                t("Nur markierte Zeilen", "Selected rows only") +
                " " +
                Math.min(b, d) +
                "–" +
                Math.max(b, d)
              }
              disabled={!!pending}
            />
          )}
        </div>
        <fieldset disabled={!!pending} className="csvParameters">
          <Field label={t("Gruppieren nach", "Group by")}>
            <select value={group} onChange={(e) => changeGroup(e.target.value)}>
              <option value="">{t("Gesamt", "Total")}</option>
              {options}
            </select>
          </Field>
          <Field label={t("Wertespalte", "Value column")}>
            <select
              value={metric}
              onChange={(e) => {
                changeMetric(e.target.value);
                if (!e.target.value) changeAggregate("count");
              }}
            >
              <option value="">{t("Alle Zeilen", "All rows")}</option>
              {options}
            </select>
          </Field>
          <Field label={t("Kennzahl", "Statistic")}>
            <select
              value={aggregate}
              onChange={(e) => changeAggregate(e.target.value)}
            >
              {Object.entries(actions).map(([id, name]) => (
                <option
                  key={id}
                  value={id}
                  disabled={!metric && id !== "count"}
                >
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("Diagrammtyp", "Chart type")}>
            <select
              value={chart}
              onChange={(e) => selectSeries(e.target.value as Series)}
            >
              <option value="bar">{t("Säulen", "Columns")}</option>
              <option value="line">{t("Linie", "Line")}</option>
              <option value="pie" disabled={!data?.canPie}>
                {t("Kreis", "Pie")}
              </option>
            </select>
          </Field>
        </fieldset>
        {result?.key !== key ? (
          <Busy />
        ) : result.error ? (
          <Issue error={result.error} />
        ) : data ? (
          <>
            <div className="csvTotal" role="status">
              <span>
                {actions[aggregate]}{" "}
                <strong>
                  {data.total === null ? "–" : localAmount(data.total)}
                </strong>
              </span>
              <span>
                {data.used} {t("von", "of")} {data.selected}{" "}
                {t("berücksichtigt", "included")}
              </span>
            </div>
            {data.used !== data.selected && (
              <small className="csvExclusions">
                {t("Ausgelassen", "Excluded")} ·{" "}
                {Object.entries(data.skipped)
                  .map(([type, n]) => n + " × " + skipped[type])
                  .join(", ")}{" "}
                · {data.examples.join(", ")}
              </small>
            )}
            {data.used > 0 ? (
              <WorkbookChart
                chart={{
                  kind: { bar: "BarChart", line: "LineChart", pie: "PieChart" }[
                    chart
                  ],
                  title:
                    actions[aggregate] + (metric ? " · " + label(metric) : ""),
                  data: data.points.map((pt: Point) => ({
                    name: pt.name,
                    exactLabel: localAmount(pt.exact),
                    value: Number(pt.exact),
                  })),
                  range: group ? label(group) : t("Gesamt", "Total"),
                }}
              />
            ) : (
              <p>
                {data.selected
                  ? t(
                      "Keine passenden Werte. Wähle eine Zahlenspalte oder zähle gefüllte Werte mit „Anzahl“.",
                      "No matching values. Choose a numeric column or count nonblank entries with Count.",
                    )
                  : t(
                      "Keine Datenzeilen. Passe Filter oder Auswahl an.",
                      "No data rows. Adjust the filter or selection.",
                    )}
              </p>
            )}
            {file.download && data.canDownload ? (
              <div className="csvDownloads">
                <Field label={t("Download", "Download")}>
                  <select
                    aria-label={t("Download", "Download")}
                    value={output}
                    onChange={(e) => {
                      fail(undefined);
                      chooseOutput(e.target.value);
                    }}
                    disabled={!!pending}
                  >
                    <option value="summary">
                      {t("Auswertung", "Summary")}
                    </option>
                    <option value="rows">
                      {t("Datenzeilen", "Data rows")}
                    </option>
                  </select>
                </Field>
                <div className="csvFormats">
                  {["csv", "tsv", "xlsx"].map((format) => (
                    <button
                      type="button"
                      key={format}
                      className={format === "xlsx" ? "primary" : "quiet"}
                      disabled={
                        !!pending ||
                        !(output === "summary" ? data.used : data.selected)
                      }
                      onClick={() => void save(format)}
                    >
                      {pending === format ? "…" : format.toUpperCase()}
                    </button>
                  ))}
                </div>
                <small>
                  {output === "rows"
                    ? t(
                        "Alle Spalten der gewählten Zeilen, auch ausgelassene Werte.",
                        "All columns of selected rows, including excluded values.",
                      )
                    : t(
                        "Je Gruppe eine Zeile. Die Arbeitsmappe enthält das Diagramm.",
                        "One row per group. The workbook includes the chart.",
                      )}
                </small>
                {!!problem && <Issue error={problem} />}
              </div>
            ) : (
              <small>
                {t(
                  "Für Downloads ist eine Exportfreigabe erforderlich.",
                  "Export permission is required for downloads.",
                )}
              </small>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export function CsvSummary(props: Selection) {
  const [open, setOpen] = useState(false);
  const title = t("Auswerten und exportieren", "Summarize and export");
  return (
    <>
      <button
        type="button"
        className="quiet csvSummaryTrigger"
        aria-label={title}
        title={title}
        onClick={() => setOpen(true)}
      >
        <ChartColumn />
        {t("Auswerten", "Summary")}
      </button>
      {open && !props.file.dirty && (
        <SummaryDialog {...props} close={() => setOpen(false)} />
      )}
    </>
  );
}

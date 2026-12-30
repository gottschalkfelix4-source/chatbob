import { useState, useEffect, useRef, useMemo, useLayoutEffect } from "react";
import {
  ArrowDownAZ,
  X,
  Bold,
  ChartColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Plus,
  Rows3,
  Columns3,
  Highlighter,
  PaintBucket,
  Pin,
  PinOff,
  SlidersHorizontal,
  SquareFunction,
} from "lucide-react";
import { fail, notify, t, region as locale, type Obj } from "./api";
import { asTextBlock, planBlock } from "./sheetClipboard";
import { Icon, Drop, Modal } from "./ui";
import { WorkbookChart } from "./WorkbookChart";
import { col, coord, display } from "./gridValues";
export { col, coord, display } from "./gridValues";
import { linkIndex } from "./formulaLinks";
import { traceable } from "./formulaInputs";
import { FormulaTrace, type TraceSource } from "./FormulaTrace";
import { SheetSort } from "./SheetSort";
import { ConditionalFormat } from "./ConditionalFormat";
import { CsvSummary, type CsvSource } from "./CsvSummary";
import "./grid.css";
import {
  useDraftInput,
  type ApplyDraft,
  type FieldActivity,
} from "./useDraftInput";

export interface EditorProps {
  traceSource?: TraceSource;
  clipboard?: { copy: boolean; paste: (ops: Obj[]) => void };
  csvFile?: CsvSource;
  v: Obj;
  anchor: string;
  range?: { key: string; start: number; end: number };
  select: (s: string) => void;
  apply: ApplyDraft;
  activity: FieldActivity;
  editable: boolean;
  zoom: number;
  ext: string;
  query: string;
  changed: Set<string>;
}
function range(first: string, last: string) {
  const [a, b] = coord(first),
    [c, d] = coord(last);
  return (
    col(Math.min(a, c)) +
    Math.min(b, d) +
    ":" +
    col(Math.max(a, c)) +
    Math.max(b, d)
  );
}
function CellInput({
  cell,
  csv,
  chart,
  value,
  apply,
  activity,
  readOnly,
  close,
}: {
  cell: string;
  csv?: boolean;
  chart?: boolean;
  value: string;
  apply: ApplyDraft;
  activity: FieldActivity;
  readOnly?: boolean;
  close?: () => void;
}) {
  const field = useDraftInput(
    value,
    (v) => ({ target: cell, value: v }),
    apply,
    activity,
  );
  if (csv)
    return (
      <textarea
        className="csvCellField"
        autoFocus={!!close}
        aria-label={
          close ? t("Zellwert", "Cell value") : t("Formelzeile", "Formula bar")
        }
        title={t(
          "Neue Zeile mit Umschalt + Eingabe",
          "Shift + Enter for a new line",
        )}
        rows={1}
        readOnly={readOnly}
        value={field.text}
        onFocus={close ? (e) => e.target.select() : undefined}
        onChange={(e) => field.change(e.target.value)}
        onBlur={() => {
          field.blur();
          close?.();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          e.stopPropagation();
          if (e.key === "Escape") field.cancel();
          if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    );
  return (
    <input
      autoFocus={!!close}
      aria-label={
        chart
          ? t("Diagrammtitel", "Chart title")
          : close
            ? t("Zellwert", "Cell value")
            : t("Formelzeile", "Formula bar")
      }
      maxLength={chart ? 150 : undefined}
      readOnly={readOnly}
      value={field.text}
      onFocus={close ? (e) => e.target.select() : undefined}
      onChange={(e) => field.change(e.target.value)}
      onBlur={() => {
        field.blur();
        close?.();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.stopPropagation();
          field.cancel();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function Grid({
  v,
  traceSource,
  csvFile,
  clipboard,
  anchor,
  select,
  apply,
  activity,
  editable,
  zoom,
  ext,
  query,
  changed,
}: EditorProps) {
  const sheets = v.sheets as Obj[];
  const ix = anchor.lastIndexOf("!"),
    sheet = sheets.find((x) => x.name === anchor.slice(0, ix)) || sheets[0];
  const activeChart = sheet.charts.find(
    (ch: Obj) => ch.anchor && ch.anchor === anchor,
  );
  const cellTarget = ix >= 0 ? anchor.slice(ix + 1) : "A1";
  const cells = sheet.cells,
    adr = activeChart ? "A1" : cellTarget.toUpperCase();
  const [first, end] = adr.split(":"),
    [a, b] = coord(first),
    [c, d] = coord(end || first);
  const cell = activeChart ? undefined : cells[first],
    value = activeChart ? activeChart.title : (cell?.raw ?? "");
  const editTarget = activeChart ? anchor : sheet.name + "!" + first;
  const [address, go] = useState(adr),
    [start, row] = useState(0),
    [left, column] = useState(0);
  const [filterCol, setFilterCol] = useState("");
  const inputFilter = useRef<HTMLInputElement>(null);
  const extension = useRef<{
    from: string;
    to: string;
    selection: string;
  } | null>(null);
  const [filter, search] = useState(""),
    [charts, graph] = useState(true),
    [filterOpen, setFilter] = useState(false);
  const [edit, enter] = useState(""),
    [plot, plotShow] = useState(false);
  const wrap = useRef<HTMLDivElement>(null),
    drag = useRef("");
  const csv = ext !== "xlsx";
  const trace = useMemo(() => (csv ? null : linkIndex(sheets)), [csv, sheets]);
  const [inspect, inspectCell] = useState("");
  const [conditions, editRules] = useState(false);
  function followReference(target: string) {
    extension.current = null;
    search("");
    setFilterCol("");
    setFilter(false);
    select(target);
  }
  const refs = useMemo(
    () => (!activeChart && !end && trace ? trace(editTarget) : []),
    [activeChart, end, trace, editTarget],
  );
  const choose = (x: string) => select(sheet.name + "!" + x);
  const count = Math.min(50000, Math.max(sheet.rows + 5, 42, b, d)),
    cols = Math.min(512, Math.max(sheet.cols + 3, 13, a, c));
  const [filterStart, filterEnd] = (sheet.filter || "").split(":");
  const [filterLeft, filterRow] = coord(filterStart);
  const [filterRight, filterLast] = coord(filterEnd || filterStart);
  function openFilter(letter = "") {
    const opening = !filterOpen || letter !== filterCol;
    setFilterCol(opening ? letter : "");
    setFilter(opening);
    search("");
    row(0);
    if (opening) requestAnimationFrame(() => inputFilter.current?.focus());
  }
  const spans = useMemo(() => {
    const map = new Map<string, { key: string; start: number; end: number }>();
    for (const rg of sheet.merged || []) {
      const [x, y] = rg.split(":");
      const [i, j] = coord(x),
        [k, l] = coord(y);
      if (
        j !== l ||
        k > 512 ||
        i >= k ||
        Math.floor((i - 1) / 20) !== Math.floor((k - 1) / 20)
      )
        continue;
      for (let z = i; z <= k; z++)
        map.set(col(z) + j, { key: x, start: i, end: k });
    }
    return map;
  }, [sheet.merged]);
  const options = useMemo(() => {
    for (const rule of sheet.choices || []) {
      for (const rg of rule.ranges) {
        const [x, y] = rg.split(":");
        const [i, j] = coord(x),
          [k, l] = coord(y || x);
        if (a >= i && a <= k && b >= j && b <= l)
          return rule.values as string[];
      }
    }
  }, [sheet.choices, a, b]);

  const width = Math.round(115 * zoom),
    height = Math.round(24 * zoom);
  const rowSize = (r: number) =>
    Math.max(height, Math.round((sheet.heights?.[r] || 0) * 1.333 * zoom));
  const columnSize = (l: string) =>
    sheet.widths?.[l] ? Math.round((sheet.widths[l] * 7 + 8) * zoom) : width;
  useLayoutEffect(() => {
    go(activeChart ? cellTarget : adr);
    if (activeChart) {
      graph(true);
      return;
    }
    const offset = rows.indexOf(b);
    if (offset >= 0) row(Math.floor(offset / 80) * 80);
    column(Math.max(0, Math.floor((a - 1) / 20) * 20));
  }, [anchor]);
  useEffect(() => {
    if (query || !anchor) row(0);
  }, [query]);
  useEffect(() => {
    if (activeChart) return;
    const el = wrap.current?.querySelector("[aria-selected=true]");
    if (el && !drag.current)
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [anchor, start, left]);
  useEffect(() => {
    const off = () => {
      drag.current = "";
    };
    window.addEventListener("pointerup", off);
    return () => window.removeEventListener("pointerup", off);
  }, []);
  const rows = useMemo(() => {
    const word = filter.trim().toLocaleLowerCase();
    const term = query.trim().toLocaleLowerCase();
    if (!word && !term) return Array.from({ length: count }, (_, i) => i + 1);
    const hits = new Set<number>();
    const matches = new Set<number>();
    for (const [k, v] of Object.entries(cells) as [string, Obj][]) {
      const n = coord(k)[1];
      const contents = [String(v.value ?? ""), String(v.raw ?? "")];
      if (typeof v.value === "number" || v.type === "d")
        contents.push(display(v, locale));
      const values = contents.map((x) => x.toLocaleLowerCase());
      if (term && values.some((x) => x.includes(term))) matches.add(n);
      if (
        word &&
        (!filterCol || (k === filterCol + n && n <= filterLast)) &&
        values.some((x) => x.includes(word))
      )
        hits.add(n);
    }
    if (!word) return [...matches].sort((a, b) => a - b);
    if (term) for (const n of hits) if (!matches.has(n)) hits.delete(n);
    if (filterCol)
      for (let i = 1; i <= Math.min(filterRow, count); i++) hits.add(i);
    return [...hits].sort((a, b) => a - b);
  }, [filter, filterCol, filterRow, filterLast, query, cells, count]);
  function update(s: string, key = first) {
    if (s !== String(cells[key]?.raw ?? "") && editable)
      apply({ target: sheet.name + "!" + key, value: s });
    enter("");
  }
  function move(x: number, y: number, extend = false) {
    const previous =
      extension.current?.selection === anchor ? extension.current : null;
    const origin = extend && previous ? previous.from : first;
    const active = extend && previous ? previous.to : first;
    const [u, v] = coord(active);
    const span = spans.get(active);
    const xx = x > 0 && span ? span.end : u;
    const index = rows.indexOf(v);
    const yy =
      y && (filter || query)
        ? (rows[Math.max(0, Math.min(rows.length - 1, index + y))] ?? v)
        : v + y;
    const next =
      col(Math.min(512, Math.max(1, xx + x))) +
      Math.max(1, Math.min(50000, yy));
    const pos = spans.get(next)?.key || next;
    const address = extend && origin !== pos ? range(origin, pos) : pos;
    extension.current = extend
      ? { from: origin, to: pos, selection: sheet.name + "!" + address }
      : null;
    choose(address);
  }
  function action(op: string, val: any) {
    apply({ op, target: sheet.name + "!" + adr, value: val });
  }
  const numeric: number[] = [],
    labels: Obj[] = [];
  const filtered = !!(filter.trim() || query.trim());
  function copySelection(event: React.ClipboardEvent) {
    if (
      edit ||
      event.target !== event.currentTarget ||
      !clipboard?.copy ||
      activeChart
    )
      return;
    event.preventDefault();
    const height = d - b + 1,
      width = c - a + 1;
    if (height * width > 2500)
      return notify(
        t(
          "Zum Kopieren höchstens 2.500 Zellen auswählen.",
          "Select up to 2,500 cells to copy.",
        ),
      );
    let remaining = 1000000;
    const block: string[][] = [];
    for (const y of rows) {
      if (y < b || y > d) continue;
      const line = [];
      for (let x = a; x <= c; x++) {
        const cell = cells[col(x) + y];
        if (cell?.state)
          return notify(
            t(
              "Formeln zuerst in Office neu berechnen.",
              "Recalculate the formulas in Office first.",
            ),
          );
        const text = display(cell, locale);
        remaining -= text.length;
        if (remaining < 0)
          return notify(
            t(
              "Bitte einen kleineren Bereich kopieren.",
              "Copy a smaller range.",
            ),
          );
        line.push(text);
      }
      block.push(line);
    }
    try {
      event.clipboardData.setData("text/plain", asTextBlock(block));
    } catch (e) {
      fail(e);
    }
  }
  function pasteSelection(event: React.ClipboardEvent) {
    if (
      edit ||
      event.target !== event.currentTarget ||
      !clipboard ||
      !editable ||
      activeChart
    )
      return;
    event.preventDefault();
    if (filtered)
      return notify(
        t(
          "Zum Einfügen zuerst den Filter und die Suche leeren.",
          "Clear filters and search before pasting.",
        ),
      );
    try {
      const data = planBlock(event.clipboardData.getData("text/plain"), {
        sheet,
        csv,
        coords: [a, b, c, d],
        column: col,
        parse: coord,
      });
      if (!data.ops.length) return;
      clipboard.paste(data.ops);
      choose(first === data.end ? first : range(first, data.end));
    } catch (error) {
      fail(error);
    }
  }
  const visible = useMemo(
    () => (filtered ? new Set(rows) : undefined),
    [filtered, rows],
  );
  let hidden = 0;
  const overLimit = (c - a + 1) * (d - b + 1) > 50000;
  let uncertain = 0;
  if (!activeChart && !overLimit) {
    for (let j = b; j <= d; j++) {
      if (visible && !visible.has(j)) {
        hidden++;
        continue;
      }
      for (let i = a; i <= c; i++) {
        const k = col(i) + j,
          source = cells[k];
        if (source?.state || source?.type === "e") {
          uncertain++;
          continue;
        }
        const n = source?.value;
        if (typeof n === "number" && Number.isFinite(n)) {
          numeric.push(n);
          labels.push({
            name: i > a ? (cells[col(a) + j]?.value ?? k) : k,
            value: n,
          });
        }
      }
    }
  }
  let sum = 0,
    compensation = 0;
  for (const n of numeric) {
    const next = sum + n;
    compensation +=
      Math.abs(sum) >= Math.abs(n) ? sum - next + n : n - next + sum;
    sum = next;
  }
  sum += compensation;
  if (!Number.isFinite(sum)) uncertain++;
  const total = sum.toLocaleString(locale, { maximumFractionDigits: 10 });
  const letters = Array.from({ length: Math.min(cols - left, 20) }, (_, i) =>
    col(i + 1 + left),
  );
  const [freezeCol, freezeRow] = coord(sheet.freeze || "A1");
  const [tools, showTools] = useState(false);
  const [space, measure] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      measure({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Keep the active cell reachable even when a frozen pane would occupy
  // the entire window after zooming or opening a software keyboard.
  const page = rows.slice(start, start + 80);
  const tops = [height],
    offsets = [42];
  for (const r of page) tops.push(tops.at(-1)! + rowSize(r));
  for (const l of letters) offsets.push(offsets.at(-1)! + columnSize(l));
  const pinnedRows = page.filter(
    (r, i) => r < freezeRow && tops[i + 1] <= space.height - height * 2,
  ).length;
  const pinnedCols = letters.filter(
    (l, i) => i + left + 1 < freezeCol && offsets[i + 1] <= space.width - width,
  ).length;
  const focusCursor = () =>
    requestAnimationFrame(() =>
      wrap.current?.querySelector<HTMLElement>(".cursor")?.focus(),
    );
  const chooseAddress = () => {
    const chart = sheet.charts.find(
      (ch: Obj) =>
        ch.anchor?.toUpperCase() === (sheet.name + "!" + address).toUpperCase(),
    );
    if (chart) {
      select(chart.anchor);
      return;
    }
    const addresses = address.split(":");
    if (
      !/^[A-Z]{1,2}[1-9]\d{0,4}(:[A-Z]{1,2}[1-9]\d{0,4})?$/.test(address) ||
      !addresses.every((k) => coord(k)[0] <= 512 && coord(k)[1] <= 50000)
    ) {
      go(activeChart ? cellTarget : adr);
      return;
    }
    extension.current = null;
    choose(
      addresses[1]
        ? range(addresses[0], addresses[1])
        : spans.get(address)?.key || address,
    );
    focusCursor();
  };
  useEffect(() => {
    const el = wrap.current?.querySelector(".cursor");
    if (el && !drag.current && space.height)
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [space.height, space.width, pinnedRows, pinnedCols, height, width]);
  function showCharts(next: boolean) {
    if (!next && activeChart) choose("A1");
    graph(next);
  }
  return (
    <div className={"workGrid" + (tools ? " toolsShown" : "")}>
      <div className="formatBar">
        {editable && !csv && !activeChart && (
          <>
            <Icon
              label={t("Fett", "Bold")}
              onClick={() => action("bold", !cell?.bold)}
            >
              <Bold />
            </Icon>
            <Drop
              trigger={
                <button className="quiet">
                  {t("Format", "Format")}
                  <ChevronDown />
                </button>
              }
              items={[
                ...Object.entries({
                  general: t("Standard", "General"),
                  euro: "Euro",
                  number: t("Zahl", "Number"),
                  percent: t("Prozent", "Percent"),
                  date: t("Datum", "Date"),
                  text: "Text",
                }).map(([v, n]) => ({
                  label: n,
                  click: () => action("format", v),
                })),
                {
                  label: t("Bedingte Formatierung", "Conditional formatting"),
                  icon: Highlighter,
                  click: () => editRules(true),
                },
              ]}
            />
            <Drop
              trigger={
                <Icon label={t("Füllung", "Fill")}>
                  <PaintBucket />
                </Icon>
              }
              items={["FBEDDB", "E7F5E9", "FFDFD9", "E5E5E5", "FFFFFF"].map(
                (x, i) => ({
                  label: [
                    t("Sand", "Sand"),
                    t("Grün", "Green"),
                    t("Rot", "Red"),
                    t("Grau", "Gray"),
                    t("Weiß", "White"),
                  ][i],
                  click: () => action("fill", x),
                }),
              )}
            />
          </>
        )}
        <Icon
          label={t("Filtern", "Filter")}
          aria-pressed={filterOpen}
          onClick={() => (filterOpen ? openFilter(filterCol) : openFilter())}
        >
          <Filter />
        </Icon>
        {editable && !activeChart && !csv && (
          <SheetSort
            sheet={sheet}
            column={col}
            point={a}
            range={[a, b, c, d]}
            table={
              sheet.filter
                ? [filterLeft, filterRow, filterRight, filterLast]
                : undefined
            }
            apply={apply}
            filtered={filtered}
          />
        )}
        {editable && !activeChart && csv && (
          <Drop
            trigger={
              <Icon
                label={
                  filtered
                    ? t(
                        "Zum Sortieren Filter löschen",
                        "Clear filters before sorting",
                      )
                    : t("Sortieren", "Sort")
                }
                disabled={filtered}
              >
                <ArrowDownAZ />
              </Icon>
            }
            items={["asc", "desc"].map((x, i) => ({
              disabled: filtered,
              label: i
                ? t("Absteigend", "Descending")
                : t("Aufsteigend", "Ascending"),
              click: () => action("sort", x),
            }))}
          />
        )}
        {csv && csvFile && !csvFile.dirty ? (
          <CsvSummary
            key={csvFile.id + ":" + csvFile.rev}
            file={csvFile}
            sheet={sheet}
            headers={!!v.options?.headers}
            numberToColumn={col}
            rows={rows}
            filtered={filtered}
            range={[a, b, c, d]}
          />
        ) : (
          <Icon
            label={t("Diagramm der Auswahl", "Chart selection")}
            disabled={!numeric.length || uncertain > 0}
            onClick={() => plotShow(true)}
          >
            <ChartColumn />
          </Icon>
        )}
        {editable && !csv && !activeChart && (
          <Drop
            items={[
              {
                label: t("Zeile einfügen", "Insert row"),
                icon: Rows3,
                click: () => action("addRow", true),
              },
              {
                label: t("Spalte einfügen", "Insert column"),
                icon: Columns3,
                click: () => action("addColumn", true),
              },
              {
                label: t("Ab hier fixieren", "Freeze here"),
                icon: Pin,
                click: () => action("freeze", true),
              },
              {
                label: t("Fixierung lösen", "Unfreeze"),
                icon: PinOff,
                click: () => action("freeze", false),
              },
              {
                label: t("Blattfilter setzen", "Set sheet filter"),
                icon: Filter,
                click: () => action("filter", true),
              },
              ...["bar", "line", "pie"].map((x, i) => ({
                disabled: filtered,
                label: [
                  t("Säulendiagramm", "Bar chart"),
                  t("Liniendiagramm", "Line chart"),
                  t("Kreisdiagramm", "Pie chart"),
                ][i],
                icon: ChartColumn,
                click: () => action("chart", x),
              })),
            ]}
          />
        )}
        {sheet.charts.length > 0 && (
          <button
            className="quiet"
            aria-pressed={charts}
            onClick={() => showCharts(!charts)}
          >
            {t("Diagramme", "Charts")}
          </button>
        )}
      </div>
      {conditions && editable && !csv && !activeChart && (
        <ConditionalFormat
          sheet={sheet}
          area={adr}
          close={() => editRules(false)}
          apply={apply}
        />
      )}
      {filterOpen && (
        <div className="gridFilter">
          <Filter aria-hidden="true" />
          <label>
            {filterCol
              ? filterCol +
                " · " +
                String(cells[filterCol + filterRow]?.value || "")
              : t("Alle Spalten", "All columns")}
          </label>
          <input
            ref={inputFilter}
            aria-label={t("Zeilen filtern", "Filter rows")}
            placeholder={t("Enthält …", "Contains …")}
            type="search"
            value={filter}
            onChange={(e) => {
              search(e.target.value);
              row(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                openFilter(filterCol);
              }
            }}
          />
          <span role="status">
            {filter
              ? Math.max(0, rows.length - (filterCol ? filterRow : 0))
              : ""}
          </span>
          <Icon
            label={t("Filter schließen", "Close filter")}
            onClick={() => openFilter(filterCol)}
          >
            <X />
          </Icon>
        </div>
      )}
      <div className="formulaBar">
        <Icon
          className="compactSheetTools"
          label={t("Tabellenwerkzeuge", "Spreadsheet tools")}
          aria-expanded={tools}
          onClick={() => showTools(!tools)}
        >
          <SlidersHorizontal />
        </Icon>
        <input
          aria-label={t("Zelladresse", "Cell address")}
          style={activeChart ? { width: "110px" } : undefined}
          value={address}
          onChange={(e) => go(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              chooseAddress();
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              go(activeChart ? cellTarget : adr);
            }
          }}
        />
        {refs.length ? (
          <Drop
            trigger={
              <Icon
                className="formulaLinks"
                label={t("Zellbezüge anzeigen", "Trace formula references")}
              >
                <SquareFunction aria-hidden="true" />
                <ChevronDown aria-hidden="true" />
              </Icon>
            }
            items={[
              !!traceSource &&
                traceable(cell) && {
                  label: t("Rechenweg anzeigen", "Show calculation steps"),
                  icon: SquareFunction,
                  click: () => inspectCell(editTarget),
                },
              ...refs.map(({ target, input, via, cell }) => {
                const label = display(cell, locale).slice(0, 90);
                return {
                  label: target + (label ? " · " + label : ""),
                  hint: input
                    ? t("Eingabe für ", "Input to ") + first
                    : via === editTarget
                      ? t("Berechnet aus ", "Calculated from ") + first
                      : t("Über ", "Via ") + via,
                  click: () => followReference(target),
                  focusAfter: () =>
                    wrap.current?.querySelector<HTMLElement>(
                      "[aria-selected=true]",
                    ) || null,
                };
              }),
            ]}
          />
        ) : (
          <i>
            {activeChart ? <ChartColumn aria-hidden="true" size={16} /> : "fx"}
          </i>
        )}
        <CellInput
          key={editTarget}
          csv={csv}
          cell={editTarget}
          chart={!!activeChart}
          value={String(value)}
          apply={apply}
          activity={activity}
          readOnly={!editable || (!!activeChart && !activeChart.editable)}
        />
      </div>
      {inspect && traceSource && inspect === editTarget && traceable(cell) && (
        <FormulaTrace
          key={traceSource.file.id + ":" + traceSource.file.rev + ":" + inspect}
          sheets={sheets}
          anchor={inspect}
          source={traceSource}
          close={() => inspectCell("")}
          jump={(target) => {
            followReference(target);
            requestAnimationFrame(() =>
              wrap.current
                ?.querySelector<HTMLElement>("[aria-selected=true]")
                ?.focus(),
            );
          }}
        />
      )}
      {cell?.state && (
        <small className="notice">
          {cell.state === "cached"
            ? t(
                "Zuletzt gespeichert, nicht neu berechnet",
                "Cached, not recalculated",
              )
            : t("Formel nicht berechnet", "Formula not evaluated")}
        </small>
      )}
      <div
        className="gridScroll scroll"
        ref={wrap}
        style={{
          scrollPaddingTop: tops[pinnedRows],
          scrollPaddingLeft: offsets[pinnedCols],
        }}
      >
        <table
          className="cells"
          role="grid"
          aria-label={sheet.name}
          aria-readonly={!editable}
          aria-multiselectable="true"
          data-lines={sheet.gridLines !== false}
          aria-rowcount={count + 1}
          aria-colcount={cols + 1}
          style={
            {
              "--ch": height + "px",
              "--cw": width + "px",
              fontSize: 14 * zoom + "px",
              width: offsets.at(-1),
            } as React.CSSProperties
          }
        >
          <colgroup>
            <col style={{ width: 42 }} />
            {letters.map((l) => (
              <col key={l} style={{ width: columnSize(l) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th aria-label={t("Markierung", "Selection")}></th>
              {letters.map((l, i) => (
                <th
                  key={l}
                  scope="col"
                  data-active={left + i + 1 >= a && left + i + 1 <= c}
                  style={{
                    left: i < pinnedCols ? offsets[i] : undefined,
                    zIndex: i < pinnedCols ? 8 : 7,
                  }}
                >
                  <button
                    tabIndex={-1}
                    aria-label={t("Spalte ", "Column ") + l}
                    onClick={() =>
                      choose(l + "1:" + l + Math.max(sheet.rows, b, 1))
                    }
                  >
                    {l}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.map((r, ri) => (
              <tr
                key={r}
                aria-rowindex={r + 1}
                style={{ "--ch": rowSize(r) + "px" } as React.CSSProperties}
              >
                <th
                  scope="row"
                  data-active={r >= b && r <= d}
                  style={
                    ri < pinnedRows ? { top: tops[ri], zIndex: 7 } : undefined
                  }
                >
                  <button
                    tabIndex={-1}
                    aria-label={t("Zeile ", "Row ") + r}
                    onClick={() =>
                      choose(
                        "A" + r + ":" + col(Math.max(sheet.cols, a, 1)) + r,
                      )
                    }
                  >
                    {r}
                  </button>
                </th>
                {letters.map((l, i) => {
                  const key = l + r,
                    z = cells[key] || {},
                    selected =
                      !activeChart &&
                      r >= b &&
                      r <= d &&
                      i + 1 + left >= a &&
                      i + 1 + left <= c;
                  const span = spans.get(key);
                  if (span && span.key !== key) return null;
                  const isHeader =
                    !!sheet.filter &&
                    r === filterRow &&
                    i + 1 + left >= filterLeft &&
                    i + 1 + left <= filterRight;
                  const fixed: React.CSSProperties = {};
                  if (ri < pinnedRows) {
                    fixed.position = "sticky";
                    fixed.top = tops[ri];
                    fixed.zIndex = 3;
                  }
                  if (i < pinnedCols) {
                    fixed.position = "sticky";
                    fixed.left = offsets[i];
                    fixed.zIndex = fixed.top ? 5 : 2;
                  }
                  const fill = z.conditional?.fill ?? z.fill;
                  const ink = z.conditional?.ink ?? z.ink;
                  const inDark =
                    fill && parseInt(fill.substring(0, 2), 16) < 135;
                  const reviewed = changed.has(sheet.name + "!" + key);
                  const keepDesign = Boolean(
                    reviewed &&
                    (changed.has("@design") || z.conditional) &&
                    fill &&
                    ink,
                  );
                  const style = {
                    ...fixed,
                    "--review-fill": keepDesign ? "#" + fill : undefined,
                    "--review-ink": keepDesign ? "#" + ink : undefined,
                    background: fill ? "#" + fill : undefined,
                    color: ink
                      ? "#" + ink
                      : fill
                        ? inDark
                          ? "white"
                          : "#222"
                        : undefined,
                    textAlign: z.align,
                    fontSize: z.size
                      ? Math.min(
                          rowSize(r) - 4,
                          Math.round(z.size * 1.333 * zoom),
                        )
                      : undefined,
                    fontWeight: z.bold ? 650 : undefined,
                  };
                  const label = display(z, locale);
                  return (
                    <td
                      key={key}
                      tabIndex={key === first ? 0 : -1}
                      data-cell={key}
                      data-design-change={keepDesign || undefined}
                      data-conditional={z.conditional?.priority}
                      aria-description={
                        [
                          keepDesign && t("Geändert", "Changed"),
                          z.conditional &&
                            t(
                              "Bedingte Formatierung",
                              "Conditional formatting",
                            ),
                        ]
                          .filter(Boolean)
                          .join(" · ") || undefined
                      }
                      aria-colindex={i + left + 2}
                      colSpan={span ? span.end - span.start + 1 : undefined}
                      data-filter={isHeader}
                      data-options={editable && !!options && key === first}
                      aria-label={key + " " + label}
                      aria-selected={selected}
                      className={
                        (typeof z.value === "number" ? "num " : "") +
                        (reviewed ? "changed " : "") +
                        (key === first && !activeChart ? "cursor" : "")
                      }
                      style={style}
                      title={key + " · " + (z.raw ?? "")}
                      onPointerDown={(e) => {
                        if (edit === key || e.button !== 0) return;
                        extension.current = null;
                        drag.current = e.shiftKey ? first : key;
                        choose(e.shiftKey ? range(first, key) : key);
                      }}
                      onPointerEnter={(e) => {
                        if (
                          drag.current &&
                          e.buttons === 1 &&
                          e.pointerType === "mouse"
                        )
                          choose(range(drag.current, key));
                      }}
                      onDoubleClick={() => editable && enter(key)}
                      onCopy={copySelection}
                      onPaste={pasteSelection}
                      onFocus={() => {
                        if (!drag.current && !selected) choose(key);
                      }}
                      onKeyDown={(e) => {
                        if (edit) return;
                        const moves: Record<string, number[]> = {
                          ArrowLeft: [-1, 0],
                          ArrowRight: [1, 0],
                          ArrowUp: [0, -1],
                          ArrowDown: [0, 1],
                        };
                        if (e.ctrlKey && !e.altKey && e.code === "Space") {
                          e.preventDefault();
                          choose(l + "1:" + l + Math.max(sheet.rows, b, 1));
                          return;
                        }
                        if (e.shiftKey && e.code === "Space") {
                          e.preventDefault();
                          choose(
                            "A" + r + ":" + col(Math.max(sheet.cols, a, 1)) + r,
                          );
                          return;
                        }
                        if (e.key in moves) {
                          e.preventDefault();
                          const [x, y] = moves[e.key];
                          move(x, y, e.shiftKey);
                          focusCursor();
                        }
                        if ((e.key === "Enter" || e.key === "F2") && editable) {
                          e.preventDefault();
                          enter(key);
                        }
                        if (e.key === "Delete" && editable) update("", key);
                      }}
                    >
                      {edit === key ? (
                        <CellInput
                          key={sheet.name + "!" + key}
                          csv={csv}
                          cell={sheet.name + "!" + key}
                          value={String(z.raw ?? "")}
                          apply={apply}
                          activity={activity}
                          readOnly={!editable}
                          close={() => enter("")}
                        />
                      ) : (
                        <>
                          {z.wrap ? (
                            <span className="cellWrap">{label}</span>
                          ) : (
                            label
                          )}
                          {isHeader && (
                            <button
                              className="columnFilter"
                              aria-label={
                                t("Spalte filtern", "Filter column") +
                                " " +
                                l +
                                " · " +
                                label
                              }
                              aria-expanded={filterOpen && filterCol === l}
                              onFocus={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                              onClick={() => openFilter(l)}
                            >
                              {filterCol === l ? <Filter /> : <ChevronDown />}
                            </button>
                          )}
                          {editable &&
                            !activeChart &&
                            options &&
                            key === first &&
                            !end && (
                              <select
                                className="cellChoice"
                                aria-label={
                                  t("Auswahl für ", "Options for ") + key
                                }
                                onPointerDown={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                                value={z.raw ?? ""}
                                onChange={(e) => update(e.target.value, key)}
                              >
                                <option value="">{t("Leer", "Blank")}</option>
                                {options.map((v, i) => (
                                  <option key={i} value={v}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                            )}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {charts && sheet.charts.length > 0 && (
        <div
          className="chartDock scroll"
          role="region"
          aria-label={t("Diagramme", "Charts")}
        >
          {sheet.charts.map((ch: Obj, i: number) => (
            <WorkbookChart
              key={ch.anchor + "-" + i}
              chart={ch}
              selected={ch.anchor === anchor}
              select={() => select(ch.anchor)}
              close={() => showCharts(false)}
              changed={changed.has(ch.anchor)}
            />
          ))}
        </div>
      )}
      <div className="bottomSheet">
        <div className="row">
          {sheets.map((s) => (
            <button
              key={s.name}
              aria-pressed={s.name === sheet.name}
              onClick={() => {
                select(s.name + "!A1");
                search("");
                setFilterCol("");
                setFilter(false);
                enter("");
                if (wrap.current) wrap.current.scrollTo(0, 0);
              }}
            >
              {s.tabColor && (
                <span
                  aria-hidden="true"
                  className="workTabColor"
                  style={{ backgroundColor: "#" + s.tabColor }}
                />
              )}
              {s.name}
            </button>
          ))}
          {sheet.charts.length > 0 && !charts && (
            <Icon
              label={t("Diagramme einblenden", "Show charts")}
              onClick={() => showCharts(true)}
            >
              <ChartColumn />
            </Icon>
          )}
          {editable && !csv && (
            <Icon
              label={t("Blatt hinzufügen", "Add sheet")}
              onClick={() => {
                const s = prompt(t("Blattname", "Sheet name"));
                if (s) action("addSheet", s);
              }}
            >
              <Plus />
            </Icon>
          )}
        </div>
        {rows.length > 80 && (
          <div className="row">
            <Icon
              label={t("Zurück", "Back")}
              disabled={!start}
              onClick={() => row(start - 80)}
            >
              <ChevronLeft />
            </Icon>
            {start + 1}–{Math.min(rows.length, start + 80)} / {rows.length}
            <Icon
              label={t("Weiter", "Next")}
              disabled={start + 80 >= rows.length}
              onClick={() => row(start + 80)}
            >
              <ChevronRight />
            </Icon>
          </div>
        )}
        {cols > 20 && (
          <div className="row">
            <button disabled={!left} onClick={() => column(left - 20)}>
              ←
            </button>
            <button
              disabled={left + 20 >= cols}
              onClick={() => column(left + 20)}
            >
              →
            </button>
          </div>
        )}
      </div>
      {(numeric.length > 0 || end || uncertain > 0) && (
        <div className="sheetStats">
          {adr} ·{" "}
          {hidden > 0 && (
            <>
              {hidden} {t("ausgeblendete Zeilen", "hidden rows")} ·{" "}
            </>
          )}
          {overLimit ? (
            t(
              "Mehr als 50.000 Zellen, für Berechnungen Analyse öffnen",
              "Over 50,000 cells, open analysis for calculations",
            )
          ) : uncertain ? (
            uncertain.toLocaleString(locale) +
            " " +
            t(
              "ungeprüfte Zellen, Summe nicht verfügbar",
              "unverified cells, total unavailable",
            )
          ) : (
            <>
              {numeric.length.toLocaleString(locale)}{" "}
              {numeric.length === 1
                ? t("Zahl", "number")
                : t("Zahlen", "numbers")}
              {numeric.length > 0 && " · Σ " + total}
              {numeric.length > 1 &&
                " · Ø " +
                  (sum / numeric.length).toLocaleString(locale, {
                    maximumFractionDigits: 10,
                  })}
            </>
          )}
        </div>
      )}
      {plot && (
        <Modal
          title={t("Auswertung", "Analysis") + " · " + adr}
          close={() => plotShow(false)}
        >
          <p>
            {numeric.length.toLocaleString(locale)}{" "}
            {numeric.length === 1
              ? t("numerischer Wert", "numeric value")
              : t("numerische Werte", "numeric values")}{" "}
            ·{" "}
            {((c - a + 1) * (d - b + 1) - numeric.length).toLocaleString(
              locale,
            )}{" "}
            {t("ausgeschlossen", "excluded")} · Σ {total}
          </p>
          <WorkbookChart
            chart={{
              kind: "BarChart",
              title: sheet.name,
              data: labels,
              range: adr,
            }}
          />
        </Modal>
      )}
    </div>
  );
}

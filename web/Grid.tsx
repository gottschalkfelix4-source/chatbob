import { useState, useEffect, useRef, useMemo } from "react";
import {
  ArrowDownAZ,
  ArrowUpAZ,
  Bold,
  ChartColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Plus,
  Search,
  TableCellsSplit,
  TableProperties,
  Rows3,
  Columns3,
  Sigma,
  Highlighter,
  PaintBucket,
  Pin,
  PinOff,
  SlidersHorizontal,
} from "lucide-react";
import { t, lang, type Obj } from "./api";
import { Icon, Drop, Field, Modal, Find } from "./ui";
import { useHub } from "./state";

export interface EditorProps {
  v: Obj;
  anchor: string;
  select: (s: string) => void;
  apply: (op: Obj) => void;
  editable: boolean;
  zoom: number;
  ext: string;
  query: string;
  changed: Set<string>;
}
export function col(n: number): string {
  return n < 1
    ? ""
    : col(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26));
}
export function coord(cell: string) {
  const m = /^([A-Z]+)(\d+)$/i.exec(cell);
  if (!m) return [1, 1];
  return [
    Array.from(m[1].toUpperCase()).reduce(
      (a, c) => a * 26 + c.charCodeAt(0) - 64,
      0,
    ),
    Number(m[2]),
  ];
}
export function display(c: Obj | undefined, locale: string) {
  if (!c || c.value == null) return c?.state === "unknown" ? "#?" : "";
  if (c.type === "d")
    return new Date(c.value).toLocaleDateString(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  if (typeof c.value !== "number") return String(c.value);
  const fmt = c.format || "";
  if (fmt.includes("€"))
    return c.value.toLocaleString(locale, {
      style: "currency",
      currency: "EUR",
    });
  if (fmt.includes("%"))
    return c.value.toLocaleString(locale, {
      style: "percent",
      maximumFractionDigits: 2,
    });
  return c.value.toLocaleString(locale, {
    maximumFractionDigits: 10,
    minimumFractionDigits: fmt.includes(".00") ? 2 : 0,
  });
}
function Chart({ chart }: { chart: Obj }) {
  const max = Math.max(1, ...chart.data.map((a: Obj) => Math.abs(+a.value)));
  return (
    <figure className="chart">
      <figcaption>{chart.title || chart.range}</figcaption>
      <div className="plot">
        {chart.data.slice(0, 40).map((a: Obj, i: number) => (
          <div className="column" key={i} title={a.name + " · " + a.value}>
            <div
              className="bar"
              style={{
                height: Math.max(1, (Math.abs(+a.value) / max) * 80) + "%",
              }}
            >
              <span>{Number(a.value).toLocaleString(lang)}</span>
            </div>
            <b className="ellipsis">{a.name}</b>
          </div>
        ))}
      </div>
      <details>
        <summary>
          {t("Datentabelle", "Data table")} · {chart.range}
        </summary>
        <table>
          <tbody>
            {chart.data.map((a: Obj, i: number) => (
              <tr key={i}>
                <th>{a.name}</th>
                <td>{a.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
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
function asNumber(n: any) {
  if (typeof n === "number") return n;
  if (typeof n !== "string" || !n.trim()) return NaN;
  return Number(n.replace("€", "").replace(/\s/g, "").replace(/,/, "."));
}
export function Grid({
  v,
  anchor,
  select,
  apply,
  editable,
  zoom,
  ext,
  query,
  changed,
}: EditorProps) {
  const h = useHub();
  const sheets = v.sheets as Obj[];
  const ix = anchor.lastIndexOf("!"),
    sheet = sheets.find((x) => x.name === anchor.slice(0, ix)) || sheets[0];
  const cells = sheet.cells,
    adr = (ix >= 0 ? anchor.slice(ix + 1) : "A1").toUpperCase();
  const [first, end] = adr.split(":"),
    [a, b] = coord(first),
    [c, d] = coord(end || first);
  const cell = cells[first],
    value = cell?.raw ?? "";
  const [formula, type] = useState(String(value)),
    [address, go] = useState(adr),
    [start, row] = useState(0),
    [left, column] = useState(0);
  const [filter, search] = useState(""),
    [charts, graph] = useState(true),
    [filterOpen, setFilter] = useState(false);
  const [edit, enter] = useState(""),
    [plot, plotShow] = useState(false);
  const wrap = useRef<HTMLDivElement>(null),
    drag = useRef(""),
    formulaRef = useRef<HTMLInputElement>(null);
  const csv = ext !== "xlsx";
  const locale = h.user.prefs.locale || (lang === "de" ? "de-DE" : "en-US");
  const choose = (x: string) => select(sheet.name + "!" + x);
  const count = Math.max(sheet.rows + 5, 18),
    cols = Math.max(sheet.cols + 3, 8);
  const width = Math.round(115 * zoom),
    height = Math.round(32 * zoom);
  useEffect(() => {
    go(adr);
    type(String(value));
    row(Math.max(0, Math.floor((b - 1) / 80) * 80));
    column(Math.max(0, Math.floor((a - 1) / 20) * 20));
  }, [anchor, value]);
  useEffect(() => {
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
    const s = (filter || query).toLocaleLowerCase();
    if (!s) return Array.from({ length: count }, (_, i) => i + 1);
    const hits = new Set<number>();
    for (const [k, v] of Object.entries(cells) as [string, Obj][])
      if (
        String(v.value).toLowerCase().includes(s) ||
        String(v.raw).toLowerCase().includes(s)
      )
        hits.add(coord(k)[1]);
    return [...hits].sort((a, b) => a - b);
  }, [filter, query, cells, count]);
  function update(s: string, key = first) {
    if (s !== String(cells[key]?.raw ?? "") && editable)
      apply({ target: sheet.name + "!" + key, value: s });
    enter("");
  }
  function move(x: number, y: number, extend = false) {
    const pos =
      col(Math.min(512, Math.max(1, a + x))) +
      Math.max(1, Math.min(50000, b + y));
    choose(extend ? range(first, pos) : pos);
  }
  function action(op: string, val: any) {
    apply({ op, target: sheet.name + "!" + adr, value: val });
  }
  const numeric: number[] = [],
    labels: Obj[] = [];
  if ((c - a + 1) * (d - b + 1) <= 50000) {
    for (let j = b; j <= d; j++)
      for (let i = a; i <= c; i++) {
        const k = col(i) + j,
          n = asNumber(cells[k]?.value);
        if (Number.isFinite(n)) {
          numeric.push(n);
          labels.push({
            name: i > a ? cells[col(a) + j]?.value || k : k,
            value: n,
          });
        }
      }
  }
  const sum = numeric.reduce((x, y) => x + y, 0);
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
  const pinnedRows = Math.max(
    0,
    Math.min(freezeRow - 1, Math.floor(space.height / height) - 3),
  );
  const pinnedCols = Math.max(
    0,
    Math.min(freezeCol - 1 - left, Math.floor((space.width - 42) / width) - 1),
  );
  useEffect(() => {
    const el = wrap.current?.querySelector(".cursor");
    if (el && !drag.current && space.height)
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [space.height, space.width, pinnedRows, pinnedCols, height, width]);
  return (
    <div className={"workGrid" + (tools ? " toolsShown" : "")}>
      <div className="formatBar">
        {editable && !csv && (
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
              items={Object.entries({
                general: "Standard",
                euro: "Euro",
                number: t("Zahl", "Number"),
                percent: t("Prozent", "Percent"),
                date: t("Datum", "Date"),
                text: "Text",
              }).map(([v, n]) => ({
                label: n,
                click: () => action("format", v),
              }))}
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
          onClick={() => {
            setFilter(!filterOpen);
            search("");
          }}
        >
          <Filter />
        </Icon>
        {editable && (
          <Drop
            trigger={
              <Icon label={t("Sortieren", "Sort")}>
                <ArrowDownAZ />
              </Icon>
            }
            items={["asc", "desc"].map((x, i) => ({
              label: i
                ? t("Absteigend", "Descending")
                : t("Aufsteigend", "Ascending"),
              click: () => action("sort", x),
            }))}
          />
        )}
        <Icon
          label={t("Diagramm der Auswahl", "Chart selection")}
          disabled={!numeric.length}
          onClick={() => plotShow(true)}
        >
          <ChartColumn />
        </Icon>
        {editable && !csv && (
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
              {
                label: t("Werte über … hervorheben", "Highlight above…"),
                icon: Highlighter,
                click: () => {
                  const v = prompt(t("Schwellenwert", "Threshold"));
                  if (v) action("conditional", v);
                },
              },
              ...["bar", "line", "pie"].map((x, i) => ({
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
            onClick={() => graph(!charts)}
          >
            {t("Diagramme", "Charts")}
          </button>
        )}
      </div>
      {filterOpen && (
        <Find
          value={filter}
          onChange={(s) => {
            search(s);
            row(0);
          }}
          autoFocus
        />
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
          value={address}
          onChange={(e) => go(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              /^[A-Z]{1,2}\d{1,5}(:[A-Z]{1,2}\d{1,5})?$/.test(address)
            )
              choose(address);
          }}
        />
        <i>fx</i>
        <input
          aria-label={t("Formelzeile", "Formula bar")}
          ref={formulaRef}
          readOnly={!editable}
          value={formula}
          onChange={(e) => type(e.target.value)}
          onBlur={() => update(formula)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              type(String(value));
              e.currentTarget.blur();
            }
          }}
        />
      </div>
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
          scrollPaddingTop: (1 + pinnedRows) * height,
          scrollPaddingLeft: 42 + pinnedCols * width,
        }}
      >
        <table
          className="cells"
          role="grid"
          aria-label={sheet.name}
          style={
            {
              "--ch": height + "px",
              "--cw": width + "px",
              fontSize: 14 * zoom + "px",
            } as React.CSSProperties
          }
        >
          <thead>
            <tr>
              <th></th>
              {letters.map((l) => (
                <th key={l}>{l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, start + 80).map((r, ri) => (
              <tr key={r}>
                <th>{r}</th>
                {letters.map((l, i) => {
                  const key = l + r,
                    z = cells[key] || {},
                    selected =
                      r >= b &&
                      r <= d &&
                      i + 1 + left >= a &&
                      i + 1 + left <= c;
                  const fixed: React.CSSProperties = {};
                  if (ri < pinnedRows) {
                    fixed.position = "sticky";
                    fixed.top = (ri + 1) * height;
                    fixed.zIndex = 3;
                  }
                  if (i < pinnedCols) {
                    fixed.position = "sticky";
                    fixed.left = 42 + i * width;
                    fixed.zIndex = fixed.top ? 5 : 2;
                  }
                  const inDark =
                    z.fill && parseInt(z.fill.substring(0, 2), 16) < 135;
                  const style = {
                    ...fixed,
                    background: z.fill ? "#" + z.fill : undefined,
                    color: z.fill ? (inDark ? "white" : "#222") : undefined,
                    fontWeight: z.bold ? 650 : undefined,
                  };
                  const label = display(z, locale);
                  return (
                    <td
                      key={key}
                      tabIndex={key === first ? 0 : -1}
                      data-cell={key}
                      aria-label={key + " " + label}
                      aria-selected={selected}
                      className={
                        (typeof z.value === "number" ? "num " : "") +
                        (changed.has(sheet.name + "!" + key)
                          ? "changed "
                          : "") +
                        (key === first ? "cursor" : "")
                      }
                      style={style}
                      title={key + " · " + (z.raw ?? "")}
                      onPointerDown={(e) => {
                        if (edit === key) return;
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
                        if (e.key in moves) {
                          e.preventDefault();
                          const [x, y] = moves[e.key];
                          move(x, y, e.shiftKey);
                          requestAnimationFrame(() =>
                            wrap.current
                              ?.querySelector<HTMLElement>(".cursor")
                              ?.focus(),
                          );
                        }
                        if ((e.key === "Enter" || e.key === "F2") && editable) {
                          e.preventDefault();
                          enter(key);
                        }
                        if (e.key === "Delete" && editable) update("", key);
                      }}
                    >
                      {edit === key ? (
                        <input
                          autoFocus
                          aria-label={t("Zellwert", "Cell value")}
                          defaultValue={z.raw ?? ""}
                          onFocus={(e) => e.target.select()}
                          onBlur={(e) => update(e.target.value, key)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                            if (e.key === "Escape") {
                              e.currentTarget.value = z.raw ?? "";
                              enter("");
                            }
                          }}
                        />
                      ) : (
                        label
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {charts &&
          sheet.charts.map((ch: Obj, i: number) => (
            <Chart chart={ch} key={i} />
          ))}
      </div>
      <div className="bottomSheet">
        <div className="row">
          {sheets.map((s) => (
            <button
              key={s.name}
              aria-pressed={s.name === sheet.name}
              onClick={() => {
                select(s.name + "!A1");
                search("");
              }}
            >
              {s.name}
            </button>
          ))}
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
      <div className="sheetStats">
        {adr} · {numeric.length} {t("Zahlen", "numbers")} · Σ{" "}
        {sum.toLocaleString(locale)}
        {numeric.length > 1 &&
          " · Ø " + (sum / numeric.length).toLocaleString(locale)}
      </div>
      {plot && (
        <Modal
          title={t("Auswertung", "Analysis") + " · " + adr}
          close={() => plotShow(false)}
        >
          <p>
            {numeric.length} {t("numerische Werte", "numeric values")} ·{" "}
            {(c - a + 1) * (d - b + 1) - numeric.length}{" "}
            {t("ausgeschlossen", "excluded")} · Σ {sum.toLocaleString(locale)}
          </p>
          <Chart chart={{ title: sheet.name, data: labels, range: adr }} />
        </Modal>
      )}
    </div>
  );
}

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ChevronDown,
  Maximize2,
  Minimize2,
  Square,
  X,
} from "lucide-react";
import { type Msg, region, t } from "./api";
import { KindIcon } from "./ui";
import "./liveOffice.css";

type Props = {
  message: Msg;
  full: boolean;
  toggle: () => void;
  close: () => void;
  onStop: () => void;
  onFormat?: (ext: string) => void;
};
type Change = {
  target: string;
  before: string;
  value: string;
  direct: boolean;
};
type Calculation = {
  result: number;
  price: number;
  unit: string;
  total?: number;
  footer: number;
  link: string;
  formula: string;
  pending: boolean;
  chart: { label: string; value: number }[];
  direction: "col" | "bar";
  partial: boolean;
};
type Sample = {
  mode: "create" | "edit";
  formats: string[];
  title: string;
  sheet: string;
  headers: string[];
  headerRow: number;
  rows: string[][];
  rowStart: number;
  rowCount: number;
  colStart: number;
  lines: string[];
  latestLine: number;
  slides: { title: string; lines: string[] }[];
  changes: Change[];
  changeCount: number;
  truncated: boolean;
  calculation?: Calculation;
};

const supported = ["xlsx", "pptx", "docx", "pdf", "csv", "tsv", "md", "txt"];
const isSheet = (ext: string) => ["xlsx", "csv", "tsv"].includes(ext);
const bounded = (s: unknown) => (typeof s === "string" ? s.slice(0, 2000) : "");
const list = (s: unknown, limit: number) =>
  Array.isArray(s) ? s.slice(0, limit) : [];
const strings = (s: unknown, limit: number) => list(s, limit).map(bounded);
const index = (n: unknown, fallback = 0) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= fallback
    ? n
    : fallback;

function computation(
  c: Partial<Calculation> | undefined,
): Calculation | undefined {
  if (!c || !index(c.result) || index(c.result) > 64 || !index(c.price)) return;
  return {
    result: index(c.result),
    price: index(c.price),
    footer: index(c.footer),
    unit: ["€", "EUR", "$", "CHF", "USD", "GBP", "£"].includes(c.unit || "")
      ? c.unit!
      : "",
    total:
      typeof c.total === "number" && Number.isFinite(c.total)
        ? c.total
        : undefined,
    link: bounded(c.link).slice(0, 32),
    formula: bounded(c.formula).slice(0, 64),
    pending: c.pending === true,
    direction: c.direction === "col" ? "col" : "bar",
    partial: c.partial === true,
    chart: list(c.chart, 6)
      .filter(
        (item) =>
          typeof item?.value === "number" && Number.isFinite(item.value),
      )
      .map((item) => ({
        label: bounded(item.label).slice(0, 50),
        value: item.value,
      })),
  };
}

// Keep the preview inert. Never render message.text, resolve links or parse
// document commands in the browser, including during incomplete edits.
function sample(
  value: Partial<Sample> | undefined,
  editing: boolean,
): Sample | undefined {
  const mode = editing ? "edit" : "create";
  if (!value || value.mode !== mode) return;
  return {
    mode,
    formats: strings(value.formats, 8),
    title: bounded(value.title),
    sheet: bounded(value.sheet),
    headers: strings(value.headers, 32),
    headerRow: index(value.headerRow),
    rows: list(value.rows, 160).map((row) => strings(row, 32)),
    rowStart: index(value.rowStart, 1),
    rowCount: index(value.rowCount),
    colStart: index(value.colStart, 1),
    lines: strings(value.lines, 180),
    latestLine: index(value.latestLine),
    slides: list(value.slides, 32).map((s) => ({
      title: bounded(s?.title),
      lines: strings(s?.lines, 48),
    })),
    changes: list(value.changes, 512).map((c) => ({
      target: bounded(c?.target),
      before: bounded(c?.before),
      value: bounded(c?.value),
      direct: c?.direct === true,
    })),
    changeCount: index(value.changeCount),
    truncated: value.truncated === true,
    calculation: computation(value.calculation),
  };
}

function col(n: number): string {
  return n < 1
    ? ""
    : col(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26));
}

function address(change?: Change) {
  const key = change?.target.split("!").at(-1)?.toUpperCase() || "";
  return /^[A-Z]{1,3}[1-9]\d{0,6}$/.test(key) ? key : "";
}

function latest(changes: Change[]) {
  return changes.filter((c) => c.direct).at(-1) ?? changes.at(-1);
}
function amount(value: number, c: Calculation) {
  return (
    value.toLocaleString(region, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + (c.unit ? " " + c.unit : "")
  );
}

function CalculationLine({ sheet, c }: { sheet: string; c: Calculation }) {
  const label = c.pending
    ? t("Zwischensumme", "Running total")
    : t("Summe", "Total");
  return (
    <div className="liveCalculation">
      <span title={sheet}>{c.footer ? col(c.result) + c.footer : sheet}</span>
      <i aria-hidden="true">ƒx</i>
      <code>{c.formula}</code>
      {c.link && (
        <span className="liveReportLink" title={c.link + "!B1"}>
          <ArrowRight aria-hidden="true" />
          {c.link}!B1
        </span>
      )}
      {c.total !== undefined && (
        <strong title={label}>{amount(c.total, c)}</strong>
      )}
    </div>
  );
}

function ChartPreview({ c, label }: { c: Calculation; label: string }) {
  const start = Math.min(0, ...c.chart.map((item) => item.value));
  const range = Math.max(0, ...c.chart.map((item) => item.value)) - start || 1;
  const zero = (-start / range) * 100;
  return (
    <figure
      className="liveSheetPlot"
      data-direction={c.direction}
      style={
        { "--loItems": c.chart.length, "--loZero": zero + "%" } as CSSProperties
      }
    >
      <figcaption>
        {label}{" "}
        {c.partial && <small>{t("Letzte 6 Positionen", "Last 6 items")}</small>}
      </figcaption>
      {c.chart.map(({ label, value }, i) => (
        <div key={i}>
          <span title={label}>{label}</span>
          <div aria-hidden="true">
            <i />
            <b
              data-outflow={value < 0}
              style={
                {
                  "--loOffset":
                    Math.min(zero, ((value - start) / range) * 100) + "%",
                  "--loExtent": (Math.abs(value) / range) * 100 + "%",
                } as CSSProperties
              }
            />
          </div>
          <span title={amount(value, c)}>{amount(value, c)}</span>
        </div>
      ))}
    </figure>
  );
}

function Sheet({ data: d }: { data: Sample }) {
  const calc = d.calculation;
  const columns = Math.max(
    d.headers.length,
    ...d.rows.map((row) => row.length),
    1,
  );
  const width = Math.max(columns, d.colStart === 1 ? 8 : columns);
  const letters = Array.from({ length: width }, (_, i) => col(i + d.colStart));
  const local = d.changes.filter(
    (c) => c.target.slice(0, c.target.lastIndexOf("!")) === d.sheet,
  );
  const edits = new Map(local.map((change) => [address(change), change]));
  const last = address(latest(local));
  const end = d.rowStart + d.rows.length - 1;
  const lastFilled =
    d.rows
      .at(-1)
      ?.map((v) => !!v.trim())
      .lastIndexOf(true) ?? -1;
  // A new calculated sheet shows the running total in the formula bar.
  // Use that address in the grid too. During edits the changed input wins.
  const computed =
    d.mode === "create" &&
    calc &&
    d.rows.length &&
    letters.includes(col(calc.result)) &&
    (!calc.footer || calc.footer === end + 1)
      ? col(calc.result) + (calc.footer || end)
      : "";
  const current =
    last ||
    computed ||
    letters[Math.max(0, lastFilled)] + (d.rows.length ? end : d.headerRow);
  const activeColumn = current.replace(/\d+$/, "");
  const activeRow = Number(current.slice(activeColumn.length));
  const head = d.headerRow || Math.max(1, d.rowStart - 1);
  return (
    <div className="liveOfficeSheet">
      <table
        className="liveOfficeGrid"
        data-compact={(!!calc && d.colStart === 1 && columns <= 4) || undefined}
        aria-label={d.sheet || t("Arbeitsblatt", "Worksheet")}
      >
        <colgroup>
          <col />
          {letters.map((l) => (
            <col key={l} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th />
            {letters.map((l) => (
              <th key={l} scope="col" data-active={activeColumn === l}>
                {l}
              </th>
            ))}
          </tr>
          {d.headers.length > 0 && (
            <tr>
              <th scope="row">{head}</th>
              {letters.map((l, i) => (
                <th
                  key={l}
                  scope="col"
                  data-cell={l + head}
                  data-live-latest={current === l + head}
                  title={d.headers[i]}
                >
                  {d.headers[i]}
                </th>
              ))}
            </tr>
          )}
        </thead>
        <tbody>
          {Array.from(
            {
              length: calc?.chart.length
                ? d.rows.length + 1
                : Math.max(26, d.rows.length + 4),
            },
            (_, i) => {
              const n = d.rowStart + i;
              const row = d.rows[i];
              const footer = n === calc?.footer;
              return (
                <tr key={n} data-total={footer || undefined}>
                  <th scope="row" data-active={activeRow === n}>
                    {n}
                  </th>
                  {letters.map((l, j) => {
                    const key = l + n;
                    const change = edits.get(key);
                    const column = j + d.colStart;
                    const span =
                      footer && calc && d.colStart === 1 ? calc.result - 1 : 1;
                    if (j > 0 && j < span) return null;
                    const currency =
                      calc && (column === calc.result || column === calc.price);
                    const raw = row?.[j] ?? change?.value ?? "";
                    const value =
                      footer && column === 1
                        ? calc?.pending
                          ? t("Zwischensumme", "Running total")
                          : t("Summe", "Total")
                        : footer &&
                            calc &&
                            column === calc.result &&
                            calc.total !== undefined
                          ? amount(calc.total, calc)
                          : currency &&
                              calc &&
                              raw !== "" &&
                              Number.isFinite(Number(raw))
                            ? amount(Number(raw), calc)
                            : raw;
                    return (
                      <td
                        key={key}
                        colSpan={j === 0 ? span : 1}
                        data-cell={key}
                        data-changed={!!change}
                        data-live-latest={key === current}
                        data-amount={currency || undefined}
                        title={value}
                      >
                        {value}
                      </td>
                    );
                  })}
                </tr>
              );
            },
          )}
        </tbody>
      </table>
      {!!calc?.chart.length && (
        <ChartPreview
          c={calc}
          label={d.headers[calc.result - d.colStart] || t("Beträge", "Amounts")}
        />
      )}
    </div>
  );
}

function TextTable({ data: d }: { data: Sample }) {
  return (
    <table className="liveOfficeTable">
      {d.headers.length > 0 && (
        <thead>
          <tr>
            {d.headers.map((cell, j) => (
              <th scope="col" key={j}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {d.rows.map((row, i) => (
          <tr
            key={d.rowStart + i}
            data-live-latest={i === d.rows.length - 1 && !d.latestLine}
          >
            {row.map((cell, j) => (
              <td key={j}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Paper({ data: d }: { data: Sample }) {
  const table = d.rows.length > 0 || d.headers.length > 0;
  const last = d.latestLine || (!d.rows.length ? d.lines.length : 0);
  return (
    <div className="liveOfficePaper">
      {d.title && <h2 dir="auto">{d.title}</h2>}
      {d.lines.map((line, i) => (
        <p key={i} data-live-latest={i + 1 === last} dir="auto">
          {line}
        </p>
      ))}
      {table && <TextTable data={d} />}
    </div>
  );
}

function Slides({ data: d }: { data: Sample }) {
  const slides = d.slides.length
    ? d.slides
    : [{ title: d.title, lines: d.lines }];
  return (
    <div className="liveOfficeDeck">
      {slides.map((slide, i) => {
        const current = i === (d.mode === "edit" ? 0 : slides.length - 1);
        const line =
          d.mode === "edit" &&
          d.latestLine &&
          d.latestLine <= slide.lines.length
            ? d.latestLine
            : slide.lines.length;
        return (
          <article className="liveOfficeSlide" key={i} data-current={current}>
            <div className="liveSlideTop">
              <span>
                {d.title !== slide.title
                  ? d.title
                  : t("Präsentation", "Presentation")}
              </span>
              {d.mode === "create" && !d.truncated && (
                <b>{String(i + 1).padStart(2, "0")}</b>
              )}
            </div>
            {slide.title && (
              <h2 dir="auto" data-live-latest={current && !line}>
                {slide.title}
              </h2>
            )}
            {slide.lines.length > 0 && (
              <ul>
                {slide.lines.map((v, j) => (
                  <li
                    key={j}
                    dir="auto"
                    data-live-latest={current && j + 1 === line}
                  >
                    {v}
                  </li>
                ))}
              </ul>
            )}
            {!d.slides.length && d.rows.length > 0 && !d.lines.length && (
              <TextTable data={d} />
            )}
          </article>
        );
      })}
    </div>
  );
}

function phaseText(phase: string, edit: boolean, ready: boolean) {
  if (phase === "save") return t("Wird gespeichert", "Saving");
  if (phase === "preview")
    return t("Vorschau wird erstellt", "Preparing preview");
  if (phase === "build") return t("Datei wird erstellt", "Creating file");
  if (["search", "fetch", "analyze"].includes(phase))
    return t("Recherche läuft", "Researching");
  if (!ready)
    return edit
      ? t("Warte auf erste Änderung", "Waiting for first change")
      : t("Warte auf erste Inhalte", "Waiting for content");
  return edit
    ? t("Änderungsvorschlag", "Proposed change")
    : t("Live-Entwurf", "Live draft");
}

function ChangeLine({ entry }: { entry: Change }) {
  const empty = t("Leer", "Blank");
  return (
    <div className="liveOfficeChange">
      <strong title={entry.target}>{entry.target}</strong>
      <del title={entry.before}>{entry.before || empty}</del>
      <ArrowRight aria-label={t("Ändern in", "Change to")} />
      <ins title={entry.value}>{entry.value || empty}</ins>
    </div>
  );
}

export default function LiveOffice(props: Props) {
  const { message: m } = props;
  if (m.role !== "assistant" || !["waiting", "running"].includes(m.state))
    return null;
  const edit = !!m.meta.edit;
  const target = m.meta.liveTarget;
  if (edit && (!target?.id || !target.rev || !target.name || target.blocked))
    return null;
  const base = edit ? target.ext : m.meta.generate;
  if (!supported.includes(base)) return null;
  return (
    <Pane
      key={m.id + ":" + base + ":" + (edit ? target.id + ":" + target.rev : "")}
      {...props}
      base={base}
    />
  );
}

function Pane({
  message: m,
  full,
  toggle,
  close,
  onStop,
  onFormat,
  base,
}: Props & { base: string }) {
  const { edit, liveTarget: target, phase, currentExt } = m.meta;
  const data = sample(m.meta.liveOffice, !!edit);
  const formats = edit
    ? [base]
    : Array.from(
        new Set(
          [
            base,
            ...strings(m.meta.formats, 8),
            ...(data?.formats || []),
          ].filter((x) => supported.includes(x)),
        ),
      );
  const [picked, pick] = useState("");
  const [hold, pause] = useState<{ data: Sample; ext: string }>();
  const [zoom, setZoom] = useState(100);
  const locked = data && hold;
  const visible = locked?.data ?? data;
  const ext =
    [locked?.ext, picked, currentExt].find((x) => formats.includes(x)) || base;
  const scroll = useRef<HTMLDivElement>(null);
  const programmatic = useRef({ top: 0, left: 0, width: 0, height: 0 });
  const sheet = isSheet(ext);
  const slides = ext === "pptx";
  const change = visible && latest(visible.changes);
  const ready =
    !!visible &&
    (sheet
      ? !!(visible.rows.length || visible.headers.length)
      : !!(
          visible.lines.length ||
          visible.rows.length ||
          visible.title ||
          visible.headers.length ||
          (slides && visible.slides.length)
        ));
  const title = edit
    ? bounded(target.name).replace(/\.[^.]+$/, "")
    : visible?.title || visible?.sheet || t("Entwurf", "Draft");
  const status = phaseText(phase, !!edit, ready);
  const stopTitle = edit
    ? t("Bearbeitung stoppen", "Stop editing")
    : t("Dateierstellung stoppen", "Stop creating file");
  const fullTitle = full
    ? t("Vollbild verlassen", "Exit fullscreen")
    : t("Vollbild", "Fullscreen");
  const closeTitle = t("Live-Vorschau schließen", "Close live preview");
  const count =
    visible?.changeCount ||
    (sheet
      ? visible?.rowCount
      : slides
        ? visible?.slides.length
        : visible?.lines.length) ||
    0;
  const units = visible?.changeCount
    ? t("Änderungen", "Changes")
    : sheet
      ? t("Zeilen", "Rows")
      : slides
        ? t("Folien", "Slides")
        : t("Zeilen", "Lines");
  const follow = () => {
    const el = scroll.current;
    if (!el || !el.clientHeight) return;
    const mark = el.querySelector<HTMLElement>('[data-live-latest="true"]');
    if (mark) {
      const box = el.getBoundingClientRect(),
        r = mark.getBoundingClientRect();
      const header =
        el.querySelector(".liveOfficeGrid thead")?.getBoundingClientRect()
          .height || 0;
      const limit = box.top + header + 10;
      let top = el.scrollTop,
        left = el.scrollLeft;
      if (r.top < limit) top += r.top - limit;
      else if (r.bottom > box.bottom - 24) top += r.bottom - box.bottom + 32;
      if (sheet) {
        const gutter =
          el.querySelector("th")?.getBoundingClientRect().width || 48;
        const columns = Math.max(
          1,
          Math.floor((el.clientWidth - gutter) / r.width),
        );
        if (r.left < box.left + gutter - 1) left += r.left - box.left - gutter;
        else if (r.right > box.left + el.clientWidth + 1)
          left += r.right - box.left - gutter - columns * r.width;
      }
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    programmatic.current = {
      top: el.scrollTop,
      left: el.scrollLeft,
      width: el.clientWidth,
      height: el.clientHeight,
    };
  };
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || locked) return;
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [m.seq, m.meta.liveOffice, locked, ext, zoom, full]);
  function freeze() {
    const el = scroll.current;
    if (!el || !ready || !data || locked) return;
    const { top, left, width, height } = programmatic.current;
    if (width !== el.clientWidth || height !== el.clientHeight) return;
    if (Math.abs(el.scrollTop - top) > 1 || Math.abs(el.scrollLeft - left) > 1)
      pause({ data, ext });
  }
  return (
    <section
      className="liveOffice"
      data-format={ext}
      data-following={!locked}
      aria-label={t("Live-Vorschau", "Live preview")}
      style={{ "--loZoom": zoom / 100 } as CSSProperties}
    >
      <header className="liveOfficeHeader">
        <div className="liveOfficeIdentity">
          <KindIcon ext={ext} />
          <strong title={title}>{title}</strong>
          <b>.{ext.toUpperCase()}</b>
        </div>
        <label className="liveOfficeSize">
          {zoom} %<ChevronDown aria-hidden="true" />
          <select
            className="liveOfficeZoom"
            aria-label="Zoom"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          >
            {[60, 75, 90, 100, 110, 125, 150, 175, 200, 240].map((n) => (
              <option key={n} value={n}>
                {n} %
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="liveOfficeFull"
          title={fullTitle}
          aria-label={fullTitle}
          onClick={toggle}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          type="button"
          className="liveOfficeClose"
          title={closeTitle}
          aria-label={closeTitle}
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div className="liveOfficeBar">
        <div className="liveOfficeStatus" role="status">
          <i aria-hidden="true" />
          {status}
        </div>
        {formats.length > 1 && (
          <div
            className="liveOfficeFormats"
            role="group"
            aria-label={t("Ausgabeformat", "Output format")}
          >
            {formats.map((x) => (
              <button
                type="button"
                key={x}
                data-format={x}
                aria-pressed={x === ext}
                onClick={() => {
                  pause(undefined);
                  pick(x);
                  onFormat?.(x);
                }}
              >
                {x.toUpperCase()}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className="liveOfficeStop"
          aria-label={stopTitle}
          title={stopTitle}
          onClick={onStop}
        >
          <Square fill="currentColor" />
          <span>{t("Stoppen", "Stop")}</span>
        </button>
      </div>
      {sheet && visible?.calculation && (
        <CalculationLine c={visible.calculation} sheet={visible.sheet} />
      )}
      <div className="liveOfficeStage">
        <div
          className="liveOfficeScroll"
          ref={scroll}
          role="region"
          aria-label={t("Entwurfsinhalt", "Draft contents")}
          tabIndex={0}
          onScroll={freeze}
        >
          {!ready || !visible ? (
            <div className="liveOfficeLoading">
              <KindIcon ext={ext} />
              <p>
                {edit
                  ? t(
                      "Die Originaldatei bleibt unverändert.",
                      "The original file remains unchanged.",
                    )
                  : t(
                      "Die ersten Inhalte erscheinen hier, sobald sie vorliegen.",
                      "The first content will appear here as soon as it is ready.",
                    )}
              </p>
            </div>
          ) : sheet ? (
            <Sheet data={visible} />
          ) : slides ? (
            <Slides data={visible} />
          ) : (
            <Paper data={visible} />
          )}
        </div>
        {locked && (
          <button
            type="button"
            className="liveOfficeLatest"
            onClick={() => pause(undefined)}
          >
            <ArrowDownToLine />
            {t("Zur neuesten Änderung", "Jump to latest change")}
          </button>
        )}
      </div>
      {change && <ChangeLine entry={change} />}
      <footer className="liveOfficeFoot">
        <span>
          {(sheet && visible?.sheet) ||
            (edit
              ? t("Original unverändert", "Original unchanged")
              : t("Vorschau", "Preview"))}
        </span>
        {visible?.truncated && <span>{t("Ausschnitt", "Excerpt")}</span>}
        {count > 0 && (
          <span>
            {units} · {count}
          </span>
        )}
      </footer>
    </section>
  );
}

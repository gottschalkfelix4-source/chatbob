import { useEffect, useId, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitCompareArrows,
} from "lucide-react";
import { readVersion } from "./readVersion";
import { ruleText } from "./sheetRules";
import { date, region, t, type Ref, type Obj } from "./api";
import "./versionCompare.css";

type Props = { file: Ref; versions: Obj[] };
type Kind =
  | "added"
  | "removed"
  | "changed"
  | "calculated"
  | "stored"
  | "layout"
  | "moved";
type Change = {
  target: string;
  kind: Kind;
  before: string | null;
  after: string | null;
};
type Result = {
  changes: Change[];
  limited: boolean;
  shortened: boolean;
  scope: string;
};
type Add = (
  target: string,
  before: string | null,
  after: string | null,
  kind?: Kind,
) => void;
const maxChanges = 120,
  maxLines = 20000,
  pageSize = 6;

function entries(list: Obj[], key = "id") {
  return new Map<string, Obj>(list.map((item) => [item[key], item]));
}
function union(a: Map<string, Obj>, b: Map<string, Obj>) {
  return new Set([...a.keys(), ...b.keys()]);
}
function number(n: number, format: string) {
  const display = n.toLocaleString(region, {
    ...(format.includes("€") && Math.abs(n) >= 0.01
      ? { maximumFractionDigits: 12 }
      : { maximumSignificantDigits: 17 }),
    ...(format.includes("€")
      ? { style: "currency", currency: "EUR" }
      : format.includes("%")
        ? { style: "percent" }
        : {}),
  });
  return display;
}
function cellText(c?: Obj) {
  if (!c) return null;
  let value = c.value;
  if (c.state === "unknown") value = t("Wert unbekannt", "Value unavailable");
  else if (typeof value === "number") value = number(value, c.format || "");
  else if (value == null) value = t("Leer", "Empty");
  else if (typeof value === "string" && c.type === "s")
    value = "“" + value + "”";
  if (c.state === "cached")
    value += t(
      " (gespeichert, nicht neu berechnet)",
      " (stored, not recalculated)",
    );
  if (c.type === "f") return c.raw + "\n" + value;
  return c.raw != null && c.raw !== c.value
    ? String(c.raw) + "\n" + value
    : String(value);
}
function cellStyle(c?: Obj) {
  return c
    ? [
        c.format,
        c.bold ? t("Fett", "Bold") : "",
        c.align,
        c.fill && "#" + c.fill,
        c.ink && "#" + c.ink,
        c.size && c.size + " pt",
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
}
function sheets(left: Obj, right: Obj, add: Add) {
  const a = entries(left.sheets, "name"),
    b = entries(right.sheets, "name");
  for (const name of union(a, b)) {
    const old = a.get(name),
      next = b.get(name);
    if (!old || !next)
      add(t("Blatt", "Sheet"), old?.name ?? null, next?.name ?? null);
    const from = entries(old?.conditions ?? [], "range");
    const to = entries(next?.conditions ?? [], "range");
    for (const range of union(from, to)) {
      const before = from.has(range) ? ruleText(from.get(range)!) : null;
      const after = to.has(range) ? ruleText(to.get(range)!) : null;
      if (before !== after)
        add(
          name +
            "!" +
            range +
            " · " +
            t("Bedingte Formatierung", "Conditional formatting"),
          before,
          after,
          "layout",
        );
    }
    const x = old?.cells ?? {},
      y = next?.cells ?? {};
    for (const address of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const p = x[address],
        q = y[address],
        target = name + "!" + address;
      const direct = p?.raw !== q?.raw || p?.type !== q?.type;
      if (direct || p?.value !== q?.value || p?.state !== q?.state) {
        const derived = !direct && p?.type === "f";
        add(
          target,
          cellText(p),
          cellText(q),
          derived ? (p.state || q.state ? "stored" : "calculated") : "changed",
        );
      } else if (
        ["format", "bold", "align", "fill", "ink", "size"].some(
          (key) => p?.[key] !== q?.[key],
        )
      ) {
        add(target, cellStyle(p), cellStyle(q), "layout");
      }
    }
  }
}

type Line = { id: string; text: string; kind: string; style?: string };
function appearance(view: Obj, key: string) {
  const design = view.appearance?.[key];
  if (!design) return "";
  return [
    design.ink && t("Schrift", "Text") + " #" + design.ink,
    design.fill && t("Fläche", "Fill") + " #" + design.fill,
    design.size && design.size + " pt",
    design.left && t("Rand", "Border") + " #" + design.left,
    design.bottom && t("Linie", "Rule") + " #" + design.bottom,
    ...(design.marks ?? []).map(
      (m: Obj) => m.start + 1 + "–" + m.end + " #" + m.fill,
    ),
  ]
    .filter(Boolean)
    .join(" · ");
}
function lines(view: Obj) {
  if (view.type === "text") {
    return (view.text as string)
      .split(/\r?\n/, maxLines + 1)
      .map(
        (text, i) =>
          ({ text, id: t("Zeile ", "Line ") + (i + 1), kind: "line" }) as Line,
      );
  }
  return (view.blocks as Obj[]).map((p): Line => ({
    id: p.id,
    kind: p.kind,
    text: p.text,
    style: [p.style, p.bold ? t("Fett", "Bold") : "", appearance(view, p.id)]
      .filter(Boolean)
      .join(" · "),
  }));
}

// Match a nearby unchanged paragraph after an insertion or deletion. Fixed
// lookahead keeps long files linear without building an N × M edit matrix.
function paragraphs(left: Obj, right: Obj, add: Add) {
  const a = lines(left),
    b = lines(right);
  let i = 0,
    j = 0;
  const same = (x?: Line, y?: Line) =>
    !!x && !!y && x.kind === y.kind && x.text === y.text;
  const remove = () => {
    const p = a[i++];
    add(p.id, p.text, null);
  };
  const insert = () => {
    const q = b[j++];
    add(q.id, null, q.text);
  };
  while (i < a.length || j < b.length) {
    if (i >= maxLines || j >= maxLines) return true;
    const p = a[i],
      q = b[j];
    if (!p) {
      insert();
      continue;
    }
    if (!q) {
      remove();
      continue;
    }
    if (same(p, q)) {
      if (p.style !== q.style)
        add(q.id, p.style ?? "", q.style ?? "", "layout");
    } else {
      let jump = 0;
      for (let d = 1; d <= 20; d++) {
        if (same(p, b[j + d])) {
          jump = d;
          break;
        }
        if (same(a[i + d], q)) {
          jump = -d;
          break;
        }
      }
      if (jump) {
        for (let n = 0; n < Math.abs(jump); n++) jump > 0 ? insert() : remove();
        continue;
      }
      add(p.id === q.id ? p.id : p.id + " → " + q.id, p.text, q.text);
    }
    i++;
    j++;
  }
  return false;
}

function shapeText(s?: Obj) {
  if (!s) return null;
  if (s.table)
    return s.table.map((row: string[]) => row.join(" | ")).join("\n");
  if (s.chart)
    return s.chart
      .map((series: Obj) => series.name + " · " + series.values.join(", "))
      .join("\n");
  if (s.image) return t("Bild", "Image");
  return s.text ?? "";
}
function position(s: Obj) {
  const cm = (n: number) => number(Math.round(n / 3600) / 100, "");
  return (
    "x " +
    cm(s.x) +
    " · y " +
    cm(s.y) +
    " · " +
    cm(s.w) +
    " × " +
    cm(s.h) +
    " cm"
  );
}
function slides(left: Obj, right: Obj, add: Add) {
  const map = (v: Obj) =>
    entries(v.slides.map((s: Obj, i: number) => ({ ...s, position: i + 1 })));
  const a = map(left),
    b = map(right);
  for (const id of union(a, b)) {
    const p = a.get(id),
      q = b.get(id);
    const title = t("Folie ", "Slide ") + (q?.position ?? p?.position);
    if (!p || !q) add(title, p?.layout ?? null, q?.layout ?? null);
    else {
      if (appearance(left, id) !== appearance(right, id))
        add(title, appearance(left, id), appearance(right, id), "layout");
      if (p.position !== q.position)
        add(title, String(p.position), String(q.position), "moved");
      if (p.layout !== q.layout) add(title, p.layout, q.layout, "layout");
    }
    if ((p?.notes || "") !== (q?.notes || ""))
      add(
        title + t(" · Notizen", " · Notes"),
        p?.notes ?? null,
        q?.notes ?? null,
      );
    const before = entries(p?.shapes ?? []),
      after = entries(q?.shapes ?? []);
    for (const key of union(before, after)) {
      const x = before.get(key),
        y = after.get(key);
      const target = title + " · " + (y?.name || x?.name || key);
      const old = shapeText(x),
        next = shapeText(y);
      if (old !== next) add(target, old, next);
      if (!x || !y) continue;
      if (appearance(left, key) !== appearance(right, key))
        add(target, appearance(left, key), appearance(right, key), "layout");
      if (x.image && y.image && x.image !== y.image)
        add(
          target,
          t("Bisheriges Bild", "Previous image"),
          t("Ersetztes Bild", "Replaced image"),
        );
      if (["x", "y", "w", "h"].some((k) => x[k] !== y[k]))
        add(target, position(x), position(y), "layout");
    }
  }
}

export function compareViews(left: Obj, right: Obj): Result {
  if (left.type !== right.type) throw new Error("format");
  const result: Result = {
    changes: [],
    limited: false,
    shortened: false,
    scope: "",
  };
  const limit = Symbol();
  const add: Add = (target, before, after, kind = "changed") => {
    if (result.changes.length >= maxChanges) throw limit;
    // Keep an excerpt near the actual change, including in long paragraphs.
    let index = 0;
    if (before && after) {
      while (
        index < before.length &&
        index < after.length &&
        before[index] === after[index]
      )
        index++;
    }
    const cut = (s: string | null) => {
      if (s === null || s.length <= 600) return s;
      result.shortened = true;
      let start = Math.min(s.length - 600, Math.max(0, index - 160));
      if (start > 0 && /[\uDC00-\uDFFF]/.test(s[start])) start--;
      let end = start + 600;
      if (/[\uD800-\uDBFF]/.test(s[end - 1])) end++;
      return (
        (start ? "…" : "") + s.slice(start, end) + (end < s.length ? "…" : "")
      );
    };
    result.changes.push({
      target: target.slice(0, 160),
      before: cut(before),
      after: cut(after),
      kind: before === null ? "added" : after === null ? "removed" : kind,
    });
  };
  try {
    switch (left.type) {
      case "sheet":
        result.scope = t(
          "Zellen, Formeln und Werte",
          "Cells, formulas and values",
        );
        sheets(left, right, add);
        break;
      case "slides":
        result.scope = t(
          "Folien, Objekte und Notizen",
          "Slides, objects and notes",
        );
        slides(left, right, add);
        break;
      case "document":
      case "text":
        result.scope =
          left.type === "document"
            ? t("Absätze und Textstile", "Paragraphs and text styles")
            : t("Textzeilen", "Text lines");
        result.limited = paragraphs(left, right, add);
        break;
      default:
        throw new Error("format");
    }
  } catch (e) {
    if (e !== limit) throw e;
    result.limited = true;
  }
  return result;
}

export async function loadComparison(
  id: string,
  from: number,
  to: number,
  signal: AbortSignal,
) {
  const before = await readVersion(id, from, signal);
  const after = await readVersion(id, to, signal);
  return compareViews(before, after);
}

function Values({
  change,
  from,
  to,
}: {
  change: Change;
  from: number;
  to: number;
}) {
  const a = Array.from(change.before ?? ""),
    b = Array.from(change.after ?? "");
  let start = 0,
    end = 0;
  const length = Math.min(a.length, b.length);
  while (start < length && a[start] === b[start]) start++;
  while (
    end < length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  return (
    <div className="vcValues">
      {[change.before, change.after].map((s, i) => {
        const Mark = i ? "ins" : "del";
        const chars = i ? b : a;
        return (
          <div key={i}>
            <small>v{i ? to : from}</small>
            <span dir="auto">
              {s === null ? (
                <i>{t("Fehlt", "Missing")}</i>
              ) : s === "" ? (
                <i>{t("Leer", "Empty")}</i>
              ) : (
                <>
                  {chars.slice(0, start).join("")}
                  <Mark>{chars.slice(start, chars.length - end).join("")}</Mark>
                  {chars.slice(chars.length - end).join("")}
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Results({ id, from, to }: { id: string; from: number; to: number }) {
  const [data, setData] = useState<Result>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [page, go] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    loadComparison(id, from, to, signal)
      .then((response) => {
        if (!signal.aborted) setData(response);
      })
      .catch(() => {
        if (!signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [id, from, to, attempt]);
  if (error)
    return (
      <div role="alert" className="vcError">
        {t(
          "Vergleich nicht verfügbar. Bitte Versionen und Zugriffsrechte prüfen.",
          "Comparison unavailable. Check versions and access.",
        )}
        <button
          type="button"
          onClick={() => {
            setError(false);
            retry(attempt + 1);
          }}
        >
          {t("Erneut versuchen", "Retry")}
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="vcLoading" role="status">
        {t("Lade gespeicherte Versionen …", "Loading saved versions…")}
      </div>
    );
  const labels: Record<Kind, string> = {
    added: t("Hinzugefügt", "Added"),
    removed: t("Entfernt", "Removed"),
    changed: t("Geändert", "Changed"),
    calculated: t("Neu berechnet", "Recalculated"),
    stored: t("Gespeicherter Wert", "Stored result"),
    layout: t("Format", "Format"),
    moved: t("Verschoben", "Moved"),
  };
  const count = data.changes.length;
  const start = page * pageSize,
    end = Math.min(start + pageSize, count);
  return (
    <>
      <div className="vcSummary">
        <small role="status">
          {data.scope}
          {count > 0 &&
            " · " +
              (start + 1) +
              "–" +
              end +
              t(" von ", " of ") +
              count +
              (data.limited ? "+" : "")}
        </small>
        {count > pageSize && (
          <>
            <button
              type="button"
              aria-label={t("Vorherige Unterschiede", "Previous differences")}
              disabled={page === 0}
              onClick={() => go(page - 1)}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              aria-label={t("Weitere Unterschiede", "More differences")}
              disabled={end === count}
              onClick={() => go(page + 1)}
            >
              <ChevronRight />
            </button>
          </>
        )}
      </div>
      {!count && !data.limited && (
        <p>
          {t(
            "Keine Unterschiede in diesen Inhalten.",
            "No differences in the compared content.",
          )}
        </p>
      )}
      {data.limited && (
        <p>
          {t(
            "Auszug begrenzt auf 120 Änderungen oder 20.000 Textzeilen.",
            "Excerpt limited to 120 changes or 20,000 text lines.",
          )}
        </p>
      )}
      {data.shortened && (
        <small>
          {t("Lange Inhalte sind gekürzt.", "Long values are shortened.")}
        </small>
      )}
      {data.changes.slice(start, end).map((change, i) => (
        <div className="vcEntry" key={start + i}>
          <div className="vcTarget">
            <bdi>{change.target}</bdi>
            <small>{labels[change.kind]}</small>
          </div>
          <Values change={change} from={from} to={to} />
        </div>
      ))}
    </>
  );
}

function Compare({ file, versions }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const current = versions.findIndex((v) => v.rev === file.rev);
  const [from, setFrom] = useState<number>(
    versions[current > 0 ? current : 1].rev,
  );
  const [to, setTo] = useState<number>(versions[0].rev);
  const swap = () => {
    setFrom(to);
    setTo(from);
  };
  function select(first: boolean) {
    return (
      <label>
        {first ? t("Von", "From") : t("Nach", "To")}
        <select
          value={first ? from : to}
          onChange={(e) => {
            const rev = Number(e.target.value);
            if (rev === (first ? to : from)) swap();
            else (first ? setFrom : setTo)(rev);
          }}
        >
          {versions.map((v) => (
            <option key={v.rev} value={v.rev}>
              v{v.rev} · {date(v.created)} · {v.author}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <section className="versionCompare">
      <button
        type="button"
        className="vcToggle quiet"
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <GitCompareArrows />
        {t("Versionen vergleichen", "Compare versions")}
        <ChevronDown />
      </button>
      <div id={id} hidden={!open}>
        {open && (
          <>
            <div className="vcChoose">
              {select(true)}
              <button
                type="button"
                onClick={swap}
                aria-label={t("Versionen tauschen", "Swap versions")}
              >
                <ArrowLeftRight />
              </button>
              {select(false)}
            </div>
            <Results key={from + "-" + to} id={file.id} from={from} to={to} />
          </>
        )}
      </div>
    </section>
  );
}

export default function VersionCompare({ file, versions }: Props) {
  const ext = (file.ext || file.name.split(".").at(-1) || "").toLowerCase();
  if (
    !/^(xlsx|docx|pptx|txt|md|markdown|log|ini|toml|yaml|yml|json|jsonl|xml|csv|tsv|py|js|ts|tsx|jsx|rs|go|java|c|cpp|h|cs|css|html|sh|ps1|sql|r|srt|vtt)$/.test(
      ext,
    )
  )
    return null;
  const list = Array.from(
    new Map(
      versions
        .filter((v) => Number.isSafeInteger(v.rev) && v.rev > 0)
        .map((v) => [v.rev, v]),
    ).values(),
  ).sort((a, b) => b.rev - a.rev);
  if (list.length < 2) return null;
  return (
    <Compare
      key={file.id + ":" + file.rev + ":" + list.map((v) => v.rev).join(",")}
      file={file}
      versions={list}
    />
  );
}

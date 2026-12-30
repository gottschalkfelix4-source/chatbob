import { region, t, type Obj } from "./api";
import { col, coord } from "./gridValues";

export const ruleColors: Record<string, [string, string, string, string]> = {
  orange: ["Orange", "Orange", "#FCDABC", "#733912"],
  green: ["Grün", "Green", "#D6EFDF", "#145440"],
  blue: ["Blau", "Blue", "#D9E8FA", "#164780"],
  red: ["Rot", "Red", "#FCE1E6", "#8E273C"],
};

export function ruleNumber(raw: string, locale: string) {
  // Parse as a decimal string. Avoid silently rounding a threshold to fit Excel.
  const source = raw.trim().replace(/\s*(?:€|EUR)$/iu, "");
  const percent = source.endsWith("%");
  const q = (percent ? source.slice(0, -1).trimEnd() : source).replace(
    /^[+-]/,
    "",
  );
  if (!/^\d[\d.,]*$/.test(q) || q.length > 36) return;
  const comma = new Intl.NumberFormat(locale).format(1.2).includes(",");
  let numeric = q;
  const de = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(q);
  const en = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(q);
  if (de && (q.includes(",") || (comma && !q.startsWith("0."))))
    numeric = q.replaceAll(".", "");
  else if (en && (q.includes(".") || (!comma && !q.startsWith("0,"))))
    numeric = q.replaceAll(",", "");
  if (!/^\d+([.,]\d+)?$/.test(numeric)) return;
  let [whole, fraction = ""] = numeric.split(/[.,]/);
  if (percent) {
    whole = whole.padStart(3, "0");
    fraction = whole.slice(-2) + fraction;
    whole = whole.slice(0, -2);
  }
  whole = whole.replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  if (
    whole.length > 15 ||
    fraction.length > 12 ||
    (whole + fraction).replace(/^0+/, "").length > 15
  )
    return;
  return (
    (source.startsWith("-") && (whole !== "0" || fraction) ? "-" : "") +
    whole +
    (fraction ? "." + fraction : "")
  );
}

export function formattedThreshold(value: string) {
  return Number(value).toLocaleString(region, {
    maximumFractionDigits: 12,
    useGrouping: false,
  });
}
export function ruleText(rule: Obj) {
  const [de, en] = ruleColors[rule.tone] ?? [];
  const comparison: Record<string, string> = {
    "<>": "≠",
    "<=": "≤",
    ">=": "≥",
  };
  return (
    (comparison[rule.comparison] ?? rule.comparison) +
    " " +
    formattedThreshold(rule.threshold) +
    " · " +
    t(de, en)
  );
}

function rectangle(area: string) {
  const [start, end] = area.split(":");
  const [left, top] = coord(start);
  const [right, bottom] = coord(end ?? start);
  return { left, top, right, bottom };
}

export function ruleConflict(area: string, rules: Obj[], current?: Obj) {
  const box = rectangle(area);
  const count = (box.right - box.left + 1) * (box.bottom - box.top + 1);
  if (count > 20000)
    return t("Markiere höchstens 20.000 Zellen.", "Select up to 20,000 cells.");
  for (const other of rules) {
    if (other === current) continue;
    const r = rectangle(other.range);
    if (
      r.top <= box.bottom &&
      r.bottom >= box.top &&
      r.left <= box.right &&
      r.right >= box.left
    )
      return t(
        "Der Bereich überschneidet sich mit " +
          other.range +
          ". Wähle die vorhandene Regel oder eine andere Markierung.",
        "The range overlaps " +
          other.range +
          ". Choose the existing rule or a different selection.",
      );
  }
}

// A local count on the current grid keeps typing independent of network
// latency. Only the server can apply and verify a rule in the actual file.
export function ruleSample(
  cells: Record<string, Obj>,
  area: string,
  op: string,
  threshold: string,
) {
  const { left, top, right, bottom } = rectangle(area);
  const value = Number(threshold);
  const compare: Record<string, (v: number) => boolean> = {
    ">": (v) => v > value,
    "<": (v) => v < value,
    ">=": (v) => v >= value,
    "<=": (v) => v <= value,
    "=": (v) => v === value,
    "<>": (v) => v !== value,
  };
  if (
    !Number.isFinite(value) ||
    !Object.hasOwn(compare, op) ||
    (right - left + 1) * (bottom - top + 1) > 20000
  )
    return;
  const sample: string[] = [];
  let matches = 0,
    unknown = 0;
  const columns = Array.from({ length: right - left + 1 }, (_, i) =>
    col(left + i),
  );
  for (let y = top; y <= bottom; y++) {
    for (const x of columns) {
      const key = x + y;
      const c = cells[key];
      if (!c) continue;
      if (c.state || c.type === "e") unknown++;
      else if (Number.isFinite(c.value) && compare[op](c.value)) {
        matches++;
        if (sample.length < 3) sample.push(key);
      }
    }
  }
  return { matches, unknown, sample };
}

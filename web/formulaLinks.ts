import type { Obj } from "./api";

type Point = { sheet: string; x: number; y: number };
type Area = { from: Point; to: Point; target: string };
type Edge = { target: string; via: string; input: boolean; cell?: Obj };

// References are reported by the bounded server calculator after a successful
// evaluation. Neither formulas nor cached Excel results are interpreted here.
export function point(value: string): Point | undefined {
  const pos = value.lastIndexOf("!");
  if (pos <= 0 || Array.from(value.slice(0, pos)).length > 31) return;
  const m = /^([A-Z]{1,2})([1-9]\d{0,4})$/.exec(value.slice(pos + 1));
  if (!m) return;
  const x = Array.from(m[1]).reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0),
    y = Number(m[2]);
  if (x <= 512 && y <= 50000) return { sheet: value.slice(0, pos), x, y };
}

export function linkIndex(sheets: Obj[]) {
  const inputs = new Map<string, string[]>(),
    direct = new Map<string, string[]>(),
    areas = new Map<string, Area[]>();
  const tabs = new Map(sheets.map((s) => [s.name, s.cells]));
  const cell = (key: string) =>
    tabs.get(key.slice(0, key.lastIndexOf("!")))?.[
      key.slice(key.lastIndexOf("!") + 1)
    ];
  for (const s of sheets) {
    for (const at in s.cells) {
      const result = s.cells[at];
      if (result.state || result.type !== "f" || !Array.isArray(result.inputs))
        continue;
      const target = s.name + "!" + at;
      for (const ref of result.inputs.slice(0, 64)) {
        if (typeof ref !== "string" || ref.length > 54 || ref === target)
          continue;
        const [a, b, extra] = ref.split(":");
        const from = point(a);
        if (!from || !tabs.has(from.sheet) || extra !== undefined) continue;
        if (b === undefined) {
          if (cell(ref)?.state) continue;
          if (!direct.has(ref)) direct.set(ref, []);
          direct.get(ref)!.push(target);
        } else {
          const to = point(from.sheet + "!" + b);
          if (!to || to.sheet !== from.sheet || to.x < from.x || to.y < from.y)
            continue;
          if (!areas.has(from.sheet)) areas.set(from.sheet, []);
          areas.get(from.sheet)!.push({ from, to, target });
        }
        if (!inputs.has(target)) inputs.set(target, []);
        inputs.get(target)!.push(ref);
      }
    }
  }
  function* children(key: string) {
    yield* direct.get(key) || [];
    const p = point(key);
    if (p)
      for (const { from, to, target } of areas.get(p.sheet) || []) {
        if (from.x <= p.x && p.x <= to.x && from.y <= p.y && p.y <= to.y)
          yield target;
      }
  }
  return (key: string) => {
    const rows: Edge[] = [];
    const seen = new Set([key]);
    const add = (target: string, via: string, input: boolean) => {
      if (seen.has(target)) return;
      seen.add(target);
      rows.push({ target, via, input, cell: cell(target) });
    };
    for (const source of inputs.get(key) || []) add(source, key, true);
    const queue = [key];
    for (const via of queue) {
      for (const target of children(via)) {
        if (seen.has(target)) continue;
        add(target, via, false);
        // One compact menu, in dependency order. A click continues the trace
        // from any selected row, even in a very large workbook.
        if (rows.length >= 72 || queue.length >= 15) return rows;
        queue.push(target);
      }
    }
    return rows;
  };
}

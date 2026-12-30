import type { Obj } from "./api";
import { point } from "./formulaLinks";
import { col } from "./gridValues";

export type TabCells = Map<string, Record<string, Obj>>;
export function traceTabs(sheets: Obj[]): TabCells {
  return new Map(sheets.map((s) => [s.name, s.cells]));
}

export function traceCell(tabs: TabCells, address: string) {
  const pos = address.lastIndexOf("!");
  if (pos < 1) return;
  return tabs.get(address.slice(0, pos))?.[address.slice(pos + 1)];
}
export function traceable(cell?: Obj) {
  return (
    cell?.type === "f" &&
    !cell.state &&
    Array.isArray(cell.inputs) &&
    cell.inputs.length > 0
  );
}

type Row = { key: string; via: string; cell?: Obj };
export const pageSize = 20;

// The server supplies the exact references consulted by its calculator.
// A large range costs only a single rectangle plus one window of rows.
// These are references, not an expression to evaluate again in JavaScript.
export function inputPage(tabs: TabCells, address: string, first = 0) {
  const root = traceCell(tabs, address);
  const items: Row[] = [];
  if (!traceable(root) || root!.inputs.length > 64) return;
  let count = 0;
  for (const ref of root!.inputs) {
    if (typeof ref !== "string" || ref.length > 84) return;
    const pos = ref.lastIndexOf("!");
    const [left, right, other] = ref.slice(pos + 1).split(":");
    const sheet = ref.slice(0, pos),
      prefix = sheet + "!";
    if (pos < 1 || !tabs.has(sheet) || other !== undefined) return;
    const from = point(prefix + left);
    const to = right === undefined ? from : point(prefix + right);
    if (!from || !to || from.x > to.x || from.y > to.y) return;
    const w = to.x - from.x + 1,
      n = w * (to.y - from.y + 1);
    if (n > 50000) return;
    for (
      let i = Math.max(0, first - count);
      i < n && items.length < pageSize;
      i++
    ) {
      const key = prefix + col(from.x + (i % w)) + (from.y + Math.floor(i / w));
      const cell = traceCell(tabs, key);
      if (key === address || cell?.state || cell?.type === "e") return;
      items.push({ key, via: ref, cell });
    }
    count += n;
  }
  return { count, items };
}

export function priorRevision(rev: number, compared?: number) {
  if (
    compared &&
    Number.isSafeInteger(compared) &&
    compared >= 1 &&
    compared < rev
  )
    return compared;
  return rev > 1 ? rev - 1 : undefined;
}

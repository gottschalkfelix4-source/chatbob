/** Reproduce the branch navigation microbenchmark with Node ≥ 24. Synthetic, no browser. */
import assert from "node:assert/strict";
import { descend, siblingsFor } from "../../web/state.ts";

function previous(list) {
  let id = list[0].id;
  for (let i = 0; i < list.length; i++) {
    const kids = list.filter((m) => m.parent === id);
    if (!kids.length) break;
    id = kids.at(-1).id;
  }
  let chosen = 0;
  for (const item of list) {
    const members = list.filter(
      (m) => m.parent === item.parent && m.role === item.role,
    );
    chosen += members.findIndex((m) => m.id === item.id) + 1;
  }
  return [id, chosen];
}
function current(list) {
  const id = descend(list, list[0].id);
  let chosen = 0;
  for (const item of list) chosen += siblingsFor(list, item).idx + 1;
  return [id, chosen];
}
function run(size) {
  const data = Array.from({ length: size }, (_, i) => ({
    id: String(i),
    parent: i ? String(i - 1) : undefined,
    role: i % 2 ? "assistant" : "user",
  }));
  const stats = { previous: [], current: [] };
  for (let i = 0; i < 8; i++) {
    for (const fn of i % 2 ? [current, previous] : [previous, current]) {
      const fresh = data.slice();
      const t = performance.now();
      const result = fn(fresh);
      const elapsed = performance.now() - t;
      assert.deepEqual(result, [String(size - 1), size]);
      if (i) stats[fn.name].push(elapsed);
    }
  }
  const median = (x) => Number(x.sort((a, b) => a - b)[3].toFixed(2));
  console.log({
    size,
    previousMs: median(stats.previous),
    currentMs: median(stats.current),
  });
}
for (const size of [512, 4096]) run(size);

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import ChangeReview, {
  compareWords,
  correction,
  reviewGroups,
  selectTargets,
} from "./ChangeReview";
import type { Obj } from "./api";

vi.mock("./api", () => ({ t: (de: string) => de }));
const first = { target: "Planung!B3", before: 150, value: 165 };
const second = { target: "Planung!C3", before: "Nord", value: "Süd" };
const third = { target: "Planung!B4", before: 1, value: 2 };
const group = { label: "Planung!3", targets: [first.target, second.target] };
const computed = {
  target: "Planung!D3",
  before: "=B3*4",
  value: "=B3*4",
  old: 600,
  new: 660,
  direct: false,
};
const original = [first, second, third];
function render(props: Partial<Parameters<typeof ChangeReview>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(ChangeReview, {
      groups: [group],
      original,
      selected: original,
      changes: [...original.map((op) => ({ ...op, direct: true })), computed],
      onSelect: vi.fn(),
      disabled: false,
      ...props,
    }),
  );
}

it("partitions known targets once, including legacy ungrouped targets", () => {
  expect(
    reviewGroups(
      [{ label: "mixed", targets: ["unknown", first.target] }, group],
      original,
    ),
  ).toEqual([
    { label: "mixed", targets: [first.target] },
    { label: group.label, targets: [second.target] },
    { label: third.target, targets: [third.target] },
  ]);
});
it("restores manual corrections in proposal order, without selecting calculated values", () => {
  const corrected = { ...first, value: 199.5 };
  const kept = new Map<string, Obj>([
    [first.target, corrected],
    [computed.target, computed],
  ]);
  const custom = { target: "Other", value: "manual" };
  const reduced = selectTargets(
    original,
    [corrected, second, third, custom],
    kept,
    group.targets,
    false,
  );
  expect(reduced).toEqual([third, custom]);
  expect(
    selectTargets(
      original,
      reduced,
      kept,
      [...group.targets, computed.target],
      true,
    ),
  ).toEqual([corrected, second, third, custom]);
  expect(first.value).toBe(165);
});
it("numbers retain their type and cell strings stay strings", () => {
  expect(correction(3, "-1,25")).toBe(-1.25);
  expect(correction(3, "0")).toBe(0);
  expect(correction("12", "001")).toBe("001");
  expect(correction("before", "")).toBe("");
  for (const invalid of [
    "",
    "1.000,1",
    "1e999",
    "NaN",
    "0x2",
    "9007199254740993",
  ])
    expect(correction(3, invalid)).toBeUndefined();
});
it("compares whole words without dropping punctuation, Unicode or whitespace", () => {
  const left = "Die  Server\nkosten 2.400 Euro. 👋";
  const right = "Für die  Server\nsind 2.400 Euro vorgesehen. 👋";
  const [a, b] = compareWords(left, right);
  expect(a.map((s) => s.text).join("")).toBe(left);
  expect(b.map((s) => s.text).join("")).toBe(right);
  expect(a.find((s) => s.text.includes("Server"))?.changed).toBe(false);
  expect(b.find((s) => s.text.includes("vorgesehen"))?.changed).toBe(true);
  const long = "wort ".repeat(12000);
  expect(compareWords(long, "Ende")[0]).toEqual([
    { text: long, changed: true },
  ]);
});
it("keeps a single complete ins element per text change and escapes HTML", () => {
  const op = {
    target: "P2",
    before: "Der Preis steigt.",
    value: "Der Preis sinkt. <img>",
  };
  const html = render({
    groups: [],
    original: [op],
    selected: [op],
    changes: [{ ...op, direct: true }],
  });
  expect(html.match(/<ins\b/g)).toHaveLength(1);
  expect(html).toContain("<mark>sinkt");
  expect(html).toContain("&lt;img&gt;");
  expect(html).not.toContain("<img");
});
it("separates formulas from direct selection, preserving the editor's diff count", () => {
  const html = render();
  expect(html.match(/class="[^"]*\bdiff\b/g)).toHaveLength(4);
  expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  expect(html).toContain("Berechnete Änderungen");
  expect(html.match(/=B3\*4/g)).toHaveLength(1);
  expect(html).toContain(">600<");
  expect(html).toContain(">660<");
  expect(html).not.toContain("Wert ändern · Planung!D3");
});
it("supports an empty or locked selection without losing excluded groups", () => {
  expect(render({ selected: [] })).not.toContain("Berechnete Änderungen");
  const html = render({ selected: [], changes: [], disabled: true });
  expect(html).toContain('aria-label="Planung!3"');
  expect(html).toContain('aria-label="Planung!B4"');
  expect(html.match(/disabled=""/g)).toHaveLength(4);
  expect(html).not.toMatch(/class="[^"]*\bdiff\b|Wert ändern|checked=""/);
});
it("does not mark retained words as removed when inserting a phrase", () => {
  const [before, after] = compareWords(
    "Der Wert steigt.",
    "Der Wert steigt leicht.",
  );
  expect(before.every((part) => !part.changed)).toBe(true);
  expect(
    after
      .filter((part) => part.changed)
      .map((part) => part.text)
      .join(""),
  ).toBe(" leicht");
});

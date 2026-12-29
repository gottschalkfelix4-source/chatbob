import { test, expect } from "vitest";
import { nextBoundary } from "./streamMotion";

test("reveals complete short Markdown boundaries together without emitting future tokens", () => {
  for (const [prefix, whole] of [
    ["##", "## A"],
    ["***", "***"],
    ["**", "**Hafen**"],
    ["~~~", "~~~python"],
    ["\x60", "\x60Wert\x60"],
  ]) {
    const text = whole + " usw.";
    const n = nextBoundary(text, 0, 1);
    if (prefix !== "***") expect(text.slice(0, n)).toBe(whole);
    else expect(n).toBe(1);
    for (let end = 1; end <= prefix.length; end++) {
      const current = text.slice(0, end);
      expect(nextBoundary(current, 0, 9)).toBe(current.length);
    }
  }
});
test("preserves Unicode graphemes as well as very long code, content and leading headings", () => {
  expect(nextBoundary("", 0, 0)).toBe(0);
  for (const whole of ["🧑🏽‍🚀", "A\u0308", "🇩🇪", "## 🧑🏽‍🚀"])
    expect(nextBoundary(whole + "...", 0, 1)).toBe(whole.length);
  const text = "a".repeat(150000) + "\n~~~js\nconst z = 2 ** 3\n~~~\n";
  let index = 0,
    out = "";
  while (index < text.length) {
    const next = nextBoundary(text, index, 873);
    expect(next).toBeGreaterThan(index);
    out += text.slice(index, next);
    index = next;
  }
  expect(out).toBe(text);
  expect(nextBoundary(text, index, 1)).toBe(index);
});

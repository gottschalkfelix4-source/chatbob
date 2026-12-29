import { test, expect } from "vitest";
import { previewBlocks, markdownBlocks } from "./markdownBlocks";

test("keeps every visible part of a divided phrase and the complete original", () => {
  const full = "Beispiel **Öl & Zubehör** für März.";
  for (let i = 0; i <= full.length; i++) {
    const raw = full.slice(0, i);
    const [part] = previewBlocks(raw);
    expect(part.replaceAll("**", "").trimEnd()).toBe(
      raw.replaceAll("*", "").trimEnd(),
    );
    expect((part.match(/\*/g) || []).length % 4).toBe(0);
    expect(markdownBlocks(raw).join("")).toBe(raw);
  }
  expect(previewBlocks(full)).toEqual([full]);
});

test("supports GFM table headers including the first divider fragments", () => {
  const head = "Einkauf\n\n| A | B | Preis |\n";
  const border = "|---|---|---|";
  for (let i = 0; i < border.length; i++)
    expect(previewBlocks(head + border.slice(0, i))).toEqual([head + border]);
  const full = head + border + "\n| 1 | 2 | 3 |";
  expect(previewBlocks(full)).toEqual([full]);
  const long = "Text. ".repeat(310) + "\n\n";
  expect(previewBlocks(long + head + "|-")).toEqual([long, head + border]);
});

test("leaves code, escaped characters, calculations and long raw lines alone", () => {
  for (const line of [
    "2 * 5 + 2 ** 3",
    "    | code",
    "Ordner_name",
    "~~~txt\n\n| A | B |",
    "\x60\x60\x60md\n**offen",
    "Text \\*Wert",
    "Datei \x60x ** y\x60",
    "[Beispiel](https://example.test/abc**",
    "x".repeat(22000) + " **abc",
    "Text | Anhang",
    "$$\n| x",
    "| A \\| B | Zahl |",
  ])
    expect(previewBlocks(line)).toEqual([line]);
});

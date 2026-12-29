import { expect, it } from "vitest";
import { spokenTarget, textAnchor, textRange } from "./officeSelection";
const file = { id: "sheet", rev: 3, name: "Kosten.xlsx", anchor: "Alt!A1" };
const cursor = { editable: true, anchor: "Planung!C3" };
it("uses Unicode code points across text selections and ignores empty ranges", () => {
  const text = "🍎 Größe 🥕.";
  const anchor = textAnchor("P2", text, 3, text.length - 1);
  expect(anchor).toBe("P2 · 3–9");
  expect(textRange(anchor)).toEqual({ key: "P2", start: 2, end: 9 });
  expect(textRange("P2 · 4–2")).toBeUndefined();
  expect(textAnchor("P2", text, 3, 3)).toBe("P2");
});
it.each([
  ["Erhöhe die markierte Zelle um zehn Prozent.", "Planung!C3"],
  ["Ändere die Auswahl.", "Planung!C3"],
  ["Ändere Zelle B vier auf 40.", "Planung!B4"],
  ["Setze B 15 auf 20", "Planung!B15"],
  ["Update cell C seven", "Planung!C7"],
  ["Setze B2:D4 auf 0.", "Planung!B2:D4"],
  ["Setze B2 bis D4 auf 0!", "Planung!B2:D4"],
  ["Ändere die Werte in AA19 : AB21", "Planung!AA19:AB21"],
  ["Fill cells B two through D four", "Planung!B2:D4"],
  ["Ändere März!C4 und A1", undefined],
  ["Setze C3:D3 und C6 auf 0.", undefined],
  ["Erhöhe C3 bis morgen", undefined],
  ["Erhöhe alle Preise um 10 %.", undefined],
  ["Setze C3 und C4 auf 0.", undefined],
  ["Korrigiere im Blatt März den Wert A1.", undefined],
])("%s", (text, address) =>
  expect(spokenTarget(text, file, cursor)).toEqual({
    ...file,
    anchor: address,
    ext: "xlsx",
  }),
);
it("never silently edits a source, pending proposal or read-only file", () => {
  for (const item of [
    { ...file, source: true },
    { ...file, proposal: "draft" },
  ])
    expect(spokenTarget("Ändere C3", item, cursor)).toBeUndefined();
  expect(
    spokenTarget("Ändere C3", file, { ...cursor, editable: false }),
  ).toBeUndefined();
  expect(spokenTarget("Was bedeutet C3?", file, cursor)).toBeUndefined();
  expect(
    spokenTarget(
      "Ersetze den markierten Absatz",
      { ...file, name: "Bericht.docx" },
      { ...cursor, anchor: "P2" },
    )?.anchor,
  ).toBe("P2");
});

it("keeps single PPTX table cells and data points for targeted edits only", () => {
  const slide = { id: "s", name: "Vortrag.pptx", rev: 5 };
  for (const [anchor, text] of [
    ["S256.2.r1c2", "Ändere die markierte Zelle auf vier."],
    ["S258.3.v1", "Setze diesen Diagrammwert auf 19,5."],
    ["S258.3.v1", "Increase the selected value by 5"],
  ]) {
    const target = { editable: true, anchor };
    expect(spokenTarget(text, slide, target)?.anchor).toEqual(anchor);
    expect(
      spokenTarget("Erkläre die markierte Zelle", slide, target),
    ).toBeUndefined();
    expect(
      spokenTarget("Ändere die markierte Zelle nicht.", slide, target),
    ).toBeUndefined();
  }
});

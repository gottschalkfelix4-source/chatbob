import { expect, it } from "vitest";
import { spokenTarget } from "./officeSelection";
const file = { id: "sheet", rev: 3, name: "Kosten.xlsx", anchor: "Alt!A1" };
const cursor = { editable: true, anchor: "Planung!C3" };
it.each([
  ["Erhöhe die markierte Zelle um zehn Prozent.", "Planung!C3"],
  ["Ändere die Auswahl.", "Planung!C3"],
  ["Ändere Zelle B vier auf 40.", "Planung!B4"],
  ["Setze B 15 auf 20", "Planung!B15"],
  ["Update cell C seven", "Planung!C7"],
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

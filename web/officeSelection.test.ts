import { expect, it } from "vitest";
import { conditionalRequest } from "./fileFollowUp";
import {
  requestedTaskLocation,
  spokenTarget,
  taskLocation,
  textAnchor,
  textRange,
} from "./officeSelection";
const file = { id: "sheet", rev: 3, name: "Kosten.xlsx", anchor: "Alt!A1" };
const cursor = { editable: true, anchor: "Planung!C3" };
it.each([
  "Mach ein Diagramm über die Ausgaben.",
  "Mach die Tabelle gleich schöner.",
  "Make a chart over the entire period.",
])("avoids a comparison rule for %s", (text) =>
  expect(conditionalRequest(text)).toBe(false),
);
it("keeps a targeted price change inside the cell the user picked", () => {
  const prompt =
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.";
  const picked = { ...cursor, picked: true };
  expect(spokenTarget(prompt, file, picked)?.anchor).toBe("Planung!C3");
  expect(spokenTarget(prompt, file, cursor)?.anchor).toBeUndefined();
  expect(
    spokenTarget(prompt, file, { ...picked, anchor: "Planung!B3:C3" })?.anchor,
  ).toBeUndefined();
  expect(
    spokenTarget("Erhöhe nur alle Preise um 10 %.", file, picked)?.anchor,
  ).toBeUndefined();
  expect(
    spokenTarget("Senke nur den Preis in D4 um 10 %.", file, picked)?.anchor,
  ).toBe("Planung!D4");
  expect(
    spokenTarget("Erhöhe nur die Preise in Spalte C.", file, picked)?.anchor,
  ).toBeUndefined();
  expect(
    spokenTarget("Erhöhe nur C4 und C5.", file, picked)?.anchor,
  ).toBeUndefined();
});
it.each([
  "erhöhen nur den speicher preis um zehn prozent laß alle formeln stehen",
  "erhöhen nur den speicher preis um zehn prozent lassalle alle formeln stehen",
  "erhöhe nur den Speicherpreis um zehn Prozent lass alle alle Formeln stehen",
  "erhöhe nur den Speicherpreis um 10 % lassalle Formeln stehen",
  "erhöhe nur den speicher preis um zehn prozent las alle formeln stehen",
  "Erhöhe nur den Speicherpreis um 10%. Lass alle Formeln stehen.",
  "Senke nur den Einkaufspreis um 1,5 % und lasse bitte alle Formeln so stehen",
  "Increase only the price by ten percent and keep all formulas intact",
])(
  "retains a single selection when formulas must be preserved · %s",
  (text) => {
    expect(spokenTarget(text, file, { ...cursor, picked: true })?.anchor).toBe(
      "Planung!C3",
    );
  },
);
it.each([
  "Erhöhe nur alle Preise und lass alle Formeln stehen",
  "Erhöhe nur die Preise in allen Zeilen. Lass alle Formeln stehen.",
  "Erhöhe nur den Speicherpreis. Ändere auch alle anderen Werte.",
  "Erhöhe nur den Preis und lass alle Formeln löschen",
  "Erhöhe nur den Preis und lassalle alle Werte ändern",
  "Erhöhe nur alle Einkaufspreise und lassalle alle Formeln stehen",
  "Increase only the total. Update every row.",
])("keeps a wider instruction distinct · %s", (text) => {
  expect(
    spokenTarget(text, file, { ...cursor, picked: true })?.anchor,
  ).toBeUndefined();
});
it.each([
  ["Prüfe meine markierte Zelle um 9 Uhr", "Planung!C3"],
  ["Erinnere mich um 09:00 an Zelle D fünf", "Planung!D5"],
  ["Beobachte Zellen D2 bis D5", "Planung!D2:D5"],
  ["Überwache D5", "Planung!D5"],
  ["Monitor cell D twelve", "Planung!D12"],
  ["Beobachte die markierte Zelle C3", "Planung!C3"],
  ["Überwache die markierte Zelle D5", undefined],
  ["Überwache Zelle D0", undefined],
  ["Beobachte Zelle C3 und D4", undefined],
  ["Beobachte Bericht!A1", undefined],
  ["Monitor the selected range B2:D3", undefined],
])(
  "resolves one task location without dropping conflicts · %s",
  (text, expected) => {
    expect(requestedTaskLocation(text, file, cursor.anchor)?.anchor).toBe(
      expected,
    );
  },
);
it("binds reminders only to a saved address with a matching file type", () => {
  expect(taskLocation(file, "Planung!C2:D4")).toEqual({
    ...file,
    anchor: "Planung!C2:D4",
  });
  for (const [name, anchor] of [
    ["Vortrag.pptx", "S256.2.r1c2"],
    ["Bericht.docx", "P2 · 2–5"],
    ["Brief.md", "L2"],
    ["Daten.csv", "Daten!B2"],
  ])
    expect(taskLocation({ ...file, name }, anchor)?.anchor).toBe(anchor);
  for (const anchor of ["Planung!Diagramm 1", "P2", "C3", undefined])
    expect(taskLocation(file, anchor)).toBeUndefined();
  expect(
    taskLocation({ ...file, proposal: "draft" }, cursor.anchor),
  ).toBeUndefined();
  expect(
    taskLocation({ ...file, source: true }, cursor.anchor),
  ).toBeUndefined();
});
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
  ["Gestalte nur die markierte Auswahl.", "Planung!C3"],
  ["Hebe die markierte Zelle in Grün hervor.", "Planung!C3"],
  ["Format only the selection.", "Planung!C3"],
  ["Make the selected cell blue.", "Planung!C3"],
  ["Hebe Werte über 625 € grün hervor.", "Planung!C3"],
  ["Markiere Werte unter sechshundert Euro rot.", "Planung!C3"],
  ["Hebe nur Werte über 7,50 im markierten Bereich grün hervor.", "Planung!C3"],
  ["Highlight values above 625", "Planung!C3"],
  ["Färbe in D2:D4 Werte unter 1.234,56 Euro grün.", "Planung!D2:D4"],
  ["Färbe B3:D4 grün", "Planung!B3:D4"],
  ["Highlight B3 through D4", "Planung!B3:D4"],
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
  for (const q of [
    "Erkläre die markierte Formatierung",
    "Färbe die Auswahl nicht blau",
    "Don't highlight the selected cells",
  ])
    expect(spokenTarget(q, file, cursor)).toBeUndefined();
  expect(
    spokenTarget("Gestalte die markierte Auswahl.", file, {
      editable: true,
      anchor: "",
    }),
  ).toBeUndefined();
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

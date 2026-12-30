import { describe, expect, it } from "vitest";
import {
  inputPage,
  traceCell,
  traceTabs,
  pageSize,
  priorRevision,
} from "./formulaInputs";
const formula = (...inputs: string[]) => ({
  type: "f",
  raw: "=SUM(A1:A5)",
  value: 5,
  inputs,
});
const root = "Bericht!B1";
function sample(...refs: string[]) {
  return traceTabs([
    { name: "A ! B", cells: { A1: { value: 5, type: "n" } } },
    { name: "Bericht", cells: { B1: formula(...refs) } },
  ]);
}
describe("Rechenweg aus bestätigten Zellbezügen", () => {
  it("zeigt alle verwendeten Eingaben einschließlich leerer Nachbarzellen in Zeilenfolge", () => {
    const tabs = sample("A ! B!A1:B2", "A ! B!D5");
    const page = inputPage(tabs, root)!;
    expect(page.items.map((v) => v.key)).toEqual([
      "A ! B!A1",
      "A ! B!B1",
      "A ! B!A2",
      "A ! B!B2",
      "A ! B!D5",
    ]);
    expect(page.items[0].cell?.value).toBe(5);
    expect(page.items[1].cell).toBeUndefined();
    expect(page.items[3].via).toBe("A ! B!A1:B2");
    expect(page.items[4].via).toBe("A ! B!D5");
    expect(traceCell(tabs, "A ! B!A1")).toEqual({ value: 5, type: "n" });
  });
  it("begrenzt die sichtbaren Zeilen, nicht die geprüfte Adresse", () => {
    const tabs = sample("A ! B!AA1:AA50000", "A ! B!AB1");
    const first = inputPage(tabs, root)!;
    expect(first.count).toBe(50001);
    expect(first.items).toHaveLength(pageSize);
    const last = inputPage(tabs, root, 49999)!;
    expect(last.items.map((v) => v.key)).toEqual([
      "A ! B!AA50000",
      "A ! B!AB1",
    ]);
  });
  it.each([
    "Unbekannt!A1",
    "A ! B!A0",
    "A ! B!A2:A1",
    "A ! B!ZZ1",
    "A ! B!A1:AB50000",
    "A ! B!A1:",
    "Bericht!B1",
  ])("verwirft ungültige Verweise %s", (key) => {
    expect(inputPage(sample(key), root)).toBeUndefined();
  });
  it("wertet weder Formeln noch alte Zwischenergebnisse im Browser aus", () => {
    const tabs = sample("A ! B!A1");
    for (const cell of [
      { type: "s", raw: "=SUM(A1:A5)" },
      { ...formula("A ! B!A1"), state: "cached" },
      { ...formula("A ! B!A1"), state: "unknown" },
      formula(),
    ]) {
      tabs.get("Bericht")!.B1 = cell;
      expect(inputPage(tabs, root)).toBeUndefined();
    }
  });
  it("öffnet nur eine frühere Version der aktuellen Datei", () => {
    expect(priorRevision(1)).toBeUndefined();
    expect(priorRevision(8, 3)).toBe(3);
    for (const invalid of [-1, 0, 1.5, 8, 11, undefined])
      expect(priorRevision(8, invalid)).toBe(7);
  });
});

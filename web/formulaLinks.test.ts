import { describe, expect, it } from "vitest";
import { linkIndex } from "./formulaLinks";

const f = (value: number, ...inputs: string[]) => ({
  value,
  type: "f",
  inputs,
});
describe("Berechnete Zellbezüge", () => {
  it("verfolgt die Abhängigkeiten über einen Bereich bis zum Bericht", () => {
    const read = linkIndex([
      {
        name: "Planung",
        cells: {
          B3: { value: 4 },
          C3: { value: 165 },
          D3: f(660, "Planung!B3", "Planung!C3"),
          D5: f(3360, "Planung!D2:D4"),
        },
      },
      { name: "Bericht", cells: { B1: f(3360, "Planung!D5") } },
    ]);
    expect(
      read("Planung!C3").map((r) => [r.target, r.via, r.cell?.value]),
    ).toEqual([
      ["Planung!D3", "Planung!C3", 660],
      ["Planung!D5", "Planung!D3", 3360],
      ["Bericht!B1", "Planung!D5", 3360],
    ]);
    expect(
      read("Planung!D3")
        .filter((r) => r.input)
        .map((r) => r.cell?.value),
    ).toEqual([4, 165]);
    expect(read("Planung!D5")[0].target).toEqual("Planung!D2:D4");
    expect(read("Planung!D6")).toEqual([]);
  });
  it("zeigt keine Bezüge unbelegter, veralteter oder externer Ergebnisse", () => {
    const read = linkIndex([
      {
        name: "Mappe",
        cells: {
          A1: { ...f(7, "Mappe!A2"), state: "cached" },
          A2: { type: "s", raw: "=A3" },
          A3: f(
            3,
            "Extern!A1",
            "Mappe!ZZ1",
            "Mappe!A0",
            "Mappe!A1",
            "Mappe!A2:Z99999",
            "Mappe!A3",
          ),
        },
      },
    ]);
    for (const a of ["A1", "A2", "A3"]) expect(read("Mappe!" + a)).toEqual([]);
  });
  it("behält große Bereiche als ein Ziel und begrenzt Zyklen", () => {
    const read = linkIndex([
      {
        name: "A ! B",
        cells: { AB2: f(9, "A ! B!AB3"), AB3: f(9, "A ! B!AA1:AB50000") },
      },
    ]);
    expect(read("A ! B!AA34000").map((r) => r.target)).toEqual([
      "A ! B!AB3",
      "A ! B!AB2",
    ]);
    expect(read("A ! B!AC34000")).toEqual([]);
    expect(read("A ! B!AB3")[0].target).toBe("A ! B!AA1:AB50000");
  });
});

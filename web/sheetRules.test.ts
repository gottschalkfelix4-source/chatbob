import { it, expect, vi } from "vitest";
import { ruleNumber, ruleText, ruleConflict, ruleSample } from "./sheetRules";
vi.mock("./api", () => ({ region: "de-DE", t: (de: string) => de }));
it.each([
  ["1.234,56 €", "de-DE", "1234.56"],
  ["1,234.56", "en-US", "1234.56"],
  ["12,5 %", "de-DE", "0.125"],
  ["0.125", "de-DE", "0.125"],
  ["1.234", "de-DE", "1234"],
  ["1.234", "en-US", "1.234"],
  ["-0,1%", "de-DE", "-0.001"],
  ["0", "de-DE", "0"],
  ["-0,00", "de-DE", "0"],
  ["0005,6000", "de-DE", "5.6"],
])("prüft den Wert %s in %s vor dem Entwurf", (text, region, expected) => {
  expect(ruleNumber(text, region)).toBe(expected);
});
it.each([
  "",
  "∞",
  "NaN",
  "1.2.3",
  "1,23.45",
  "1234567890123456",
  "=1+2",
  "1e2",
  "1:%",
  "0,0000000000001",
  "5 bis 10",
])("lehnt %s ab", (text) => {
  expect(ruleNumber(text, "de-DE")).toBeUndefined();
});
it("nennt Vergleich, Wert und Farbe in der Übersicht", () => {
  expect(
    ruleText({ comparison: "<=", tone: "green", threshold: "1200.50" }),
  ).toBe("≤ 1200,5 · Grün");
});

it.each([
  [">", ["B4"]],
  ["<", ["B2"]],
  ["=", ["B3"]],
  [">=", ["B3", "B4"]],
  ["<=", ["B2", "B3"]],
  ["<>", ["B2", "B4"]],
] as const)(
  "zählt bei %s nur bestätigte Zahlen und Ergebnisse",
  (operator, expected) => {
    const cells = {
      B2: { value: 0 },
      B3: { value: 7.5, type: "f" },
      B4: { value: 10 },
      B5: { value: 10, state: "cached" },
      B6: { type: "e", value: "#VALUE!" },
      B7: { value: "-1" },
      B8: { value: false },
      C2: { value: 20 },
    };
    expect(ruleSample(cells, "B2:B20", operator, "7.5")).toEqual({
      matches: expected.length,
      unknown: 2,
      sample: expected,
    });
  },
);
it("erkennt überlappende Zellen auch an den Rändern", () => {
  const rules = [{ range: "B3:C6" }, { range: "D4:D20" }];
  expect(ruleConflict("B3:C6", rules, rules[0])).toBeUndefined();
  expect(ruleConflict("C7:C20", rules)).toBeUndefined();
  expect(ruleConflict("A1:F7", rules)).toContain("B3:C6");
  expect(ruleConflict("D20", rules)).toContain("D4:D20");
  expect(ruleConflict("A1:A20001", [])).toContain("20.000");
  expect(ruleSample({}, "A1:A20001", "<", "0")).toBeUndefined();
});

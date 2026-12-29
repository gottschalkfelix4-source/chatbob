import { describe, expect, it, vi } from "vitest";
vi.mock("./api", () => ({ t: (de: string) => de }));
import {
  asTextBlock,
  readBlock,
  planBlock,
  pasteBatch,
  splitUndo,
} from "./sheetClipboard";
const base = {
  sheet: {
    name: "Planung",
    cells: { B2: { raw: 2 }, D2: { type: "f", raw: "=B2*C2" } },
  },
  coords: [2, 2, 2, 2],
  csv: false,
  column: (n: number) => String.fromCharCode(64 + n),
  parse: (pos: string) => [pos.charCodeAt(0) - 64, Number(pos.slice(1))],
};
describe("Zellbereiche kopieren und einfügen", () => {
  it("liest Tabulatoren, Umlaute, Anführungszeichen und Zeilenumbrüche", () => {
    const data = [
      ["001", "Käse", "Text\tmit Tab"],
      ["", "mehr\nZeilen", 'A "B"'],
    ];
    expect(readBlock(asTextBlock(data) + "\r\n")).toEqual(data);
    expect(readBlock("a\tb\r\n1\t\r\n")).toEqual([
      ["a", "b"],
      ["1", ""],
    ]);
  });
  it.each([
    "",
    "x\ty\nz",
    'a\t"kein Ende',
    '"Ende"abc',
    "\0",
    "A".repeat(32768),
    "a\t".repeat(250),
  ])("weist ungültige Daten zurück", (text) => {
    expect(() => readBlock(text)).toThrow();
  });
  it("erzeugt normale Zelländerungen und ignoriert unveränderte Zellen", () => {
    const data = planBlock("2\t10,50\r\n8\t12,00", base);
    expect(data.end).toBe("C3");
    expect(data.ops.map((v) => v.target)).toEqual([
      "Planung!C2",
      "Planung!B3",
      "Planung!C3",
    ]);
    expect(data.ops[0].value).toBe("10,50");
    expect(planBlock("3", base).end).toBe("B2");
  });
  it("verhindert aktive Formeln, erhält negative Beträge und Textkennungen", () => {
    const text = "=A1+A2\t-2,00\n+SUM(A1)\t001\n\u200b@A3\t'Z";
    expect(planBlock(text, base).ops.map((v) => v.value)).toEqual([
      "'=A1+A2",
      "-2,00",
      "'+SUM(A1)",
      "001",
      "'\u200b@A3",
      "''Z",
    ]);
    expect(asTextBlock([["=A1", "－K", "-23", "01"]])).toBe(
      "'=A1\t'－K\t-23\t01",
    );
    expect(planBlock("=A1", { ...base, csv: true }).ops[0].value).toBe("=A1");
  });
  it("prüft vorab alle Zielzellen", () => {
    expect(() => planBlock("3\t4\t5", base)).toThrow(/D2/);
    expect(() =>
      planBlock("a\nb", { ...base, coords: [1, 50000, 1, 50000] }),
    ).toThrow();
    expect(() =>
      planBlock("a\nb", { ...base, coords: [1, 2, 2, 4] }),
    ).toThrow();
    expect(() =>
      planBlock("3\t4", {
        ...base,
        sheet: { ...base.sheet, merged: ["A2:D2"] },
      }),
    ).toThrow();
  });
  it("bildet genau einen Rückgängig-Schritt ohne Änderung der Datenübertragung", () => {
    const first = { target: "Planung!A1", value: "Name" };
    const data = planBlock("3\t4", base).ops;
    const body = JSON.stringify(data);
    pasteBatch(data, 1);
    expect(splitUndo([first, ...data])).toEqual([[first], data]);
    expect(splitUndo([...data, first])).toEqual([data, [first]]);
    expect(JSON.stringify(data)).toBe(body);
    expect(() => pasteBatch(data, 249)).toThrow(/250/);
  });
});

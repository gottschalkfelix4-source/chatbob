import { expect, test } from "vitest";
import { sourceLocations } from "./sourceLocations";

test("prioritizes late certified cells and ignores unknown versions, sheet names and wrong rows", () => {
  const sources = [
    ...Array.from({ length: 170 }, (_, i) => "Planung!B" + (i + 1)),
    "Plan!West (2026)!AA173",
  ];
  const file = { sources, anchor: "Planung!B166" };
  expect(
    sourceLocations(file, "Siehe 'Plan!West (2026)'!$AA$173, B160 und Fremd!B2")
      .first,
  ).toEqual(["Planung!B166", "Plan!West (2026)!AA173", "Planung!B160"]);
  expect(
    sourceLocations({ sources, anchor: "B250" }, "Fremd!B2 B250 A1 TestB4")
      .first,
  ).toEqual([]);
});

test("avoids guessing ambiguous cells across sheets and supports qualified names", () => {
  const file = {
    sources: ["Planung!B3", "Bericht!B3", "A+B!C1", "Carlo's!D4"],
  };
  expect(sourceLocations(file, "B3").first).toEqual([]);
  expect(
    sourceLocations(file, "siehe Bericht!B3, 'Carlo''s'!D4 und A+B!C1").first,
  ).toEqual(["Bericht!B3", "Carlo's!D4", "A+B!C1"]);
});

test("selects only authorized PDF pages and never derives a target from the answer", () => {
  const file = { sources: ["PDF1", "PDF2", "PDF3"], anchor: "PDF77" };
  expect(
    sourceLocations(file, "Seite 20, S. 2, Page 3, PDF1, PDF8").first,
  ).toEqual(["PDF2", "PDF3", "PDF1"]);
  expect(sourceLocations(file, "Seite 77, PDF333, Page 19").first).toEqual([]);
  expect(
    sourceLocations({ sources: [], anchor: "PDF1" }, "Seite 1").first,
  ).toEqual([]);
});

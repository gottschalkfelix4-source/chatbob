import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import VersionCompare, { compareViews, loadComparison } from "./VersionCompare";

const api = vi.hoisted(() => ({
  call: vi.fn(),
  english: false,
  region: "de-DE",
}));
vi.mock("./api", () => ({
  call: api.call,
  get region() {
    return api.region;
  },
  date: () => "Datum",
  t: (de: string, en: string) => (api.english ? en : de),
}));
beforeEach(() => {
  api.call.mockReset();
  api.english = false;
  api.region = "de-DE";
});

const row = (value: number) => ({
  raw: value,
  value,
  type: "n",
  format: "#.##0,00 €",
});
const formula = (raw: string, value: number | null, state?: string) => ({
  raw,
  value,
  type: "f",
  state,
});
const book = (cells: object) => ({
  type: "sheet",
  sheets: [{ name: "Planung", cells }],
});
const text = (value: string) => ({ type: "text", text: value });
const doc = (...values: string[]) => ({
  type: "document",
  blocks: values.map((text, i) => ({
    text,
    id: "P" + (i + 1),
    kind: "paragraph",
    style: "Normal",
  })),
});

it("distinguishes manual edits from dependent results and retains formulas across sheets", () => {
  const costs = (n: number, total: number) => ({
    type: "sheet",
    sheets: [
      {
        name: "Planung",
        cells: {
          B3: row(4),
          C3: row(n),
          D3: formula("=B3*C3", 4 * n),
          D5: formula("=SUM(D2:D4)", total),
        },
      },
      { name: "Bericht", cells: { A1: formula("=Planung!D5", total) } },
    ],
  });
  const result = compareViews(costs(150, 3300), costs(165, 3360));
  expect(result.changes.map((c) => [c.target, c.kind])).toEqual([
    ["Planung!C3", "changed"],
    ["Planung!D3", "calculated"],
    ["Planung!D5", "calculated"],
    ["Bericht!A1", "calculated"],
  ]);
  expect(result.changes[0].before).toContain("150");
  expect(result.changes[0].after).toContain("165");
  expect(result.changes[1]).toMatchObject({
    before: "=B3*C3\n600",
    after: "=B3*C3\n660",
  });
  expect(result.changes[3].after).toContain("3.360");
});

it("formats displayed changes with the profile region while keeping formulas intact", () => {
  const compare = () =>
    compareViews(
      book({ A1: formula("=1", 1) }),
      book({ A1: formula("=1250.5", 1250.5) }),
    ).changes[0].after;
  api.english = true;
  expect(compare()).toBe("=1250.5\n1.250,5");
  api.region = "de-CH";
  expect(compare()).toMatch(/^=1250\.5\n1['’]250\.5$/);
  api.english = false;
  api.region = "en-GB";
  expect(compare()).toBe("=1250.5\n1,250.5");
});

it("distinguishes formula replacement with identical output, stale results and unknown values", () => {
  const a = book({
    A1: formula("=1+1", 2),
    A2: formula("=CUSTOM()", 4),
    B3: row(0),
  });
  const b = book({
    A1: formula("=2", 2),
    A2: formula("=CUSTOM()", 4, "cached"),
    C1: formula("=CUSTOM()", null, "unknown"),
  });
  const { changes } = compareViews(a, b);
  expect(changes[0]).toMatchObject({
    kind: "changed",
    before: "=1+1\n2",
    after: "=2\n2",
  });
  expect(changes[1].kind).toBe("stored");
  expect(changes[1].after).toContain("nicht neu berechnet");
  expect(changes[2]).toMatchObject({
    target: "Planung!B3",
    kind: "removed",
    after: null,
  });
  expect(changes[3].after).toContain("Wert unbekannt");
});

it("includes numeric rule changes even without a single matching cell", () => {
  const withRule = (threshold: string) => ({
    type: "sheet",
    sheets: [
      {
        name: "Planung",
        cells: {},
        conditions: [
          { range: "C2:C5", tone: "blue", comparison: ">", threshold },
        ],
      },
    ],
  });
  expect(compareViews(withRule("500.00"), withRule("400.10")).changes).toEqual([
    {
      target: "Planung!C2:C5 · Bedingte Formatierung",
      kind: "layout",
      before: "> 500 · Blau",
      after: "> 400,1 · Blau",
    },
  ]);
});

it("detects CSV raw changes and keeps formula-looking plain text inert", () => {
  const c = { type: "n", value: 7 };
  const result = compareViews(
    book({ A1: { ...c, raw: "007" } }),
    book({
      A1: { ...c, raw: "7" },
      B1: { type: "s", raw: "=1+1", value: "=1+1" },
    }),
  );
  expect(result.changes[0].before).toContain("007");
  expect(result.changes[1].after).toBe("“=1+1”");
});

it("aligns inserted lines and deleted paragraphs without shifting the rest", () => {
  const changes = compareViews(
    text("eins\r\ndrei"),
    text("eins\nzwei\ndrei"),
  ).changes;
  expect(changes).toEqual([
    { target: "Zeile 2", kind: "added", before: null, after: "zwei" },
  ]);
  expect(
    compareViews(doc("Titel", "Text", "Ende"), doc("Titel", "Ende")).changes,
  ).toEqual([{ target: "P2", kind: "removed", before: "Text", after: null }]);
  const styled = doc("Text");
  styled.blocks[0].style = "Heading 1";
  expect(compareViews(doc("Text"), styled).changes[0].kind).toBe("layout");
  expect(compareViews(doc(""), doc("")).changes).toEqual([]);
});

it("reports highlights and shape colours even if the wording did not change", () => {
  const word = doc("In den Garten");
  const wordWithMark = {
    ...word,
    appearance: { P1: { marks: [{ start: 3, end: 6, fill: "EDF8F2" }] } },
  };
  expect(compareViews(word, wordWithMark).changes).toMatchObject([
    {
      target: "P1",
      kind: "layout",
      after: expect.stringContaining("4–6 #EDF8F2"),
    },
  ]);
  const slides = {
    type: "slides",
    slides: [{ id: "S4", shapes: [{ id: "S4.2", text: "A", name: "Title" }] }],
  };
  expect(
    compareViews(slides, {
      ...slides,
      appearance: { "S4.2": { fill: "164780" } },
    }).changes,
  ).toMatchObject([{ kind: "layout", after: "Fläche #164780" }]);
});

it("follows slide and shape IDs through reordering, notes, tables, text, and image replacement", () => {
  const slide = (n: number) => ({
    id: "S" + n,
    layout: "Blank",
    notes: "",
    shapes: [],
  });
  const a = {
    ...slide(1),
    shapes: [
      { id: "S1.1", name: "Titel", text: "A" },
      { id: "S1.2", name: "Tabelle", table: [["B"]] },
      { id: "S1.3", name: "Bild", image: "hiddenImage1" },
    ],
  };
  const b = {
    ...slide(1),
    notes: "Text",
    shapes: [
      { id: "S1.2", name: "Tabelle", table: [["C"]] },
      { id: "S1.3", name: "Bild", image: "hiddenImage2" },
      { id: "S1.1", name: "Titel", text: "D" },
    ],
  };
  const result = compareViews(
    { type: "slides", slides: [a, slide(2)] },
    { type: "slides", slides: [slide(2), b] },
  );
  expect(result.changes).toContainEqual({
    target: "Folie 2 · Titel",
    kind: "changed",
    before: "A",
    after: "D",
  });
  expect(result.changes).toContainEqual({
    target: "Folie 2 · Tabelle",
    kind: "changed",
    before: "B",
    after: "C",
  });
  expect(result.changes.some((c) => c.kind === "moved")).toBe(true);
  expect(result.changes.some((c) => c.target.includes("Notizen"))).toBe(true);
  expect(JSON.stringify(result)).not.toContain("hiddenImage");
});

it("bounds output and text scan and retains the end of long edited lines", () => {
  const many = compareViews(text("a\n".repeat(150)), text("b\n".repeat(150)));
  expect(many.limited).toBe(true);
  expect(many.changes).toHaveLength(120);
  const prefix = "X".repeat(10000);
  const long = compareViews(text(prefix + "a"), text(prefix + "b"));
  expect(long.shortened).toBe(true);
  expect(long.changes[0].after).toMatch(/b$/);
  expect(long.changes[0].after!.length).toBeLessThan(605);
  expect(
    compareViews(text("\n".repeat(21000)), text("\n".repeat(21000) + "tail"))
      .limited,
  ).toBe(true);
});

const response = (rev: number) => ({
  file: { id: "doc", actions: ["view"] },
  rev,
  view: text("v" + rev),
});

it("performs only two serial read-authorized GET requests", async () => {
  const signal = new AbortController().signal;
  let finish!: (value: unknown) => void;
  api.call
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(response(1));
  const pending = loadComparison("doc", 2, 1, signal);
  expect(api.call).toHaveBeenCalledTimes(1);
  finish(response(2));
  expect((await pending).changes[0]).toMatchObject({
    before: "v2",
    after: "v1",
  });
  expect(api.call.mock.calls).toEqual([
    ["files/doc/view?rev=2", "GET", undefined, signal],
    ["files/doc/view?rev=1", "GET", undefined, signal],
  ]);
});

it.each([
  { ...response(1), file: { id: "other", actions: ["view"] } },
  response(3),
  { ...response(1), file: { id: "doc", actions: [] } },
])("rejects foreign, mismatched and unauthorized responses", async (result) => {
  api.call.mockResolvedValueOnce(result);
  await expect(
    loadComparison("doc", 1, 2, new AbortController().signal),
  ).rejects.toThrow();
  expect(api.call).toHaveBeenCalledTimes(1);
});

it("does not fetch the second version after cancellation", async () => {
  const abort = new AbortController();
  api.call.mockResolvedValueOnce(response(1));
  const pending = loadComparison("doc", 1, 2, abort.signal);
  abort.abort();
  await expect(pending).rejects.toThrow();
  expect(api.call).toHaveBeenCalledTimes(1);
});

it("keeps comparison collapsed, read-free and hidden for unsupported formats or a single version", () => {
  const render = (name: string, revs: number[]) =>
    renderToStaticMarkup(
      createElement(VersionCompare, {
        file: { id: "doc", name, rev: 1 },
        versions: revs.map((rev) => ({ rev })),
      }),
    );
  expect(render("book.xlsx", [1, 2])).toContain('aria-expanded="false"');
  expect(render("notes.docx", [1, 2])).toContain("Versionen vergleichen");
  expect(render("book.xlsx", [1, 1])).toBe("");
  expect(render("image.png", [1, 2])).toBe("");
  api.english = true;
  expect(render("deck.pptx", [1, 2])).toContain("Compare versions");
  expect(api.call).not.toHaveBeenCalled();
});

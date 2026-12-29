import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi, it, expect } from "vitest";
import type { Msg } from "./api";
import LiveOffice from "./LiveOffice";
vi.mock("./ui", () => ({ KindIcon: () => null }));
vi.mock("./api", () => ({ t: (de: string) => de, region: "de-DE" }));
const preview = {
  mode: "create",
  title: "Monatsbericht",
  formats: ["xlsx", "pptx", "pdf"],
  sheet: "Kosten",
  headers: ["Zeit", "Betrag"],
  headerRow: 3,
  rows: [
    ["Mai", "10"],
    ["Juni", "12"],
  ],
  rowStart: 4,
  rowCount: 2,
  colStart: 1,
  lines: ["Auswertung", "Ergebnis"],
  slides: [{ title: "Juni", lines: ["Verlauf", "Gesamtwert"] }],
};
const render = (meta: object, state = "running") =>
  renderToStaticMarkup(
    createElement(LiveOffice, {
      message: {
        id: "draft",
        owner: "a",
        role: "assistant",
        seq: 3,
        state,
        text: "RAW RESPONSE",
        created: 1,
        chat: "c",
        model: "m",
        meta,
      } as Msg,
      full: false,
      toggle: vi.fn(),
      close: vi.fn(),
      onStop: vi.fn(),
    }),
  );
it("waits for content and never exposes raw or finished replies", () => {
  const html = render({ generate: "pdf" });
  expect(html).toContain("liveOfficeLoading");
  expect(html).toContain("Dateierstellung stoppen");
  expect(html).not.toMatch(
    /answerActivity|RAW RESPONSE|Herunterladen|download/,
  );
  expect(render({ generate: "xlsx", liveOffice: preview }, "done")).toBe("");
  expect(render({ edit: true, liveOffice: preview })).toBe("");
});
it("renders the current requested format rather than an invented artifact", () => {
  const view = render({
    generate: "xlsx",
    currentExt: "pptx",
    liveOffice: preview,
  });
  expect(view).toContain("liveOfficeSlide");
  expect(view).toContain("Gesamtwert");
  expect(view).not.toContain("liveOfficeGrid");
  expect(view).toContain('data-live-latest="true"');
  const paper = render({
    generate: "pdf",
    liveOffice: { ...preview, lines: ["<img src=x>"] },
  });
  expect(paper).toContain("liveOfficePaper");
  expect(paper).toContain("&lt;img src=x&gt;");
  expect(paper).not.toContain("<img");
});
it("keeps worksheet coordinates, shifted columns, and explicit edits", () => {
  const html = render({
    edit: true,
    liveTarget: { id: "book", name: "Kosten.xlsx", ext: "xlsx", rev: 1 },
    liveOffice: {
      ...preview,
      mode: "edit",
      colStart: 27,
      rowStart: 22,
      changeCount: 2,
      changes: [
        { target: "Kosten!AB23", before: "12", value: "18", direct: true },
        { target: "Bericht!AA22", before: "42", value: "47", direct: false },
      ],
    },
  });
  expect(html).toContain('data-cell="AA22"');
  expect(html).toContain(
    'data-cell="AB23" data-changed="true" data-live-latest="true"',
  );
  expect(html).toContain("Kosten!AB23");
  expect(html).not.toContain("Bericht!AA22");
  expect(html).not.toContain('data-cell="AA22" data-changed="true"');
  expect(html).toContain("Bearbeitung stoppen");
  expect(html).not.toContain("liveOfficeFormats");
});
it("never guesses missing work from a foreign edit", () => {
  const target = { id: "book", rev: 1, name: "Buch.xlsx", ext: "xlsx" };
  expect(
    render({ edit: true, liveTarget: target, liveOffice: preview }),
  ).not.toContain("Monatsbericht");
  expect(
    render({
      edit: true,
      liveTarget: { ...target, blocked: true },
      liveOffice: preview,
    }),
  ).toBe("");
});

it("renders only the server-validated total, linked cell and chart", () => {
  const calc = {
    price: 3,
    result: 4,
    footer: 4,
    total: 3300,
    link: "Bericht",
    unit: "€",
    formula: "=SUM(D2:D3)",
    pending: true,
    chart: [
      { label: "<b>Server</b>", value: 2400 },
      { label: "Posten", value: 900 },
      { label: "XSS", value: "<img>" },
    ],
  };
  const text = render({
    generate: "xlsx",
    liveOffice: {
      ...preview,
      headers: ["Posten", "Menge", "Preis", "Betrag"],
      headerRow: 1,
      rowStart: 2,
      rows: [
        ["Server", "2", "1200", "2400"],
        ["Posten", "3", "300", "900"],
      ],
      calculation: calc,
    },
  });
  expect(text).toContain("3.300,00 €");
  expect(text).toContain("=SUM(D2:D3)");
  expect(text).toContain("Zwischensumme");
  expect(text).toContain(
    'data-cell="D4" data-changed="false" data-live-latest="true"',
  );
  expect(text.match(/data-live-latest="true"/g)).toHaveLength(1);
  expect(text).toContain("Bericht!B1");
  expect(text).toContain("&lt;b&gt;Server");
  expect(text).not.toContain("XSS");
  expect(text).not.toContain("<img");
});

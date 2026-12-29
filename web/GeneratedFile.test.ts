import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi, it, expect } from "vitest";
import type { Msg } from "./api";
import GeneratedFile, {
  FileExcerpt,
  DraftPreview,
  outputFile,
  outputFiles,
} from "./GeneratedFile";
import { Answer } from "./Answer";
vi.mock("./Playback", () => ({ default: () => null }));
vi.mock("./DocumentSources", () => ({ default: () => null }));
vi.mock("./streamMotion", () => ({
  newTurn: () => false,
  useStreamText: (m: Msg) => m.text,
}));
vi.mock("./api", () => ({
  t: (de: string) => de,
  url: (s: string) => "/api/" + s,
}));
vi.mock("./state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state")>()),
  useHub: () => ({
    user: { id: "u" },
    can: () => true,
    catalog: { models: [] },
    chat: { editable: true },
  }),
}));
vi.mock("./ui", () => ({
  KindIcon: () => null,
  Action: () => null,
  Icon: ({ label }: { label: string }) => createElement("button", null, label),
  Drop: ({ items }: { items: { label?: string }[] }) =>
    items
      .filter(Boolean)
      .map((x) => x.label)
      .join(" "),
}));
const sample = {
  kind: "file",
  id: "abc123",
  rev: 2,
  name: "Plan.xlsx",
  actions: ["view", "download"],
};
const card = (extra: object = {}) =>
  renderToStaticMarkup(
    createElement(GeneratedFile, {
      m: {
        state: "done",
        role: "assistant",
        meta: { generated: { ...sample, ...extra } },
      } as unknown as Msg,
    }),
  );
it("shows only explicitly allowed actions and pins the preview revision", () => {
  const html = card();
  expect(html).toContain("preview?rev=2&amp;scale=1.3&amp;compact=true");
  expect(html).toContain('loading="lazy"');
  expect(html).toContain("Öffnen");
  expect(html).toContain("Herunterladen");
  expect(card({ actions: ["view"] })).not.toContain("Herunterladen");
});
it.each([
  { blocked: true },
  { rev: 0 },
  { kind: "chat" },
  { id: "../xyz" },
  { actions: ["download"] },
  { name: "Plan.exe" },
])("hides unavailable or unsafe files %o", (extra) => {
  expect(card(extra)).not.toMatch(/<img|<button|Plan\./);
});
it("escapes cell content and bounds excerpts", () => {
  const view = {
    sheets: [
      {
        name: "Plan",
        rows: 100,
        cols: 10,
        cells: {
          A1: { value: "<img>" },
          E1: { value: "omit" },
          A7: { value: "omit" },
        },
      },
    ],
  };
  const html = renderToStaticMarkup(createElement(FileExcerpt, { view }));
  expect(html).toContain("&lt;img&gt;");
  expect(html).not.toContain("omit");
});

function message(meta: Msg["meta"], state = "done"): Msg {
  return {
    id: "answer",
    state,
    role: "assistant",
    owner: "u",
    text: "RAW MODEL RESPONSE",
    meta,
  } as Msg;
}

const second = { ...sample, id: "abc456", name: "Plan.pdf", actions: ["view"] };
it("opens the first allowed output and preserves the rights of later files", () => {
  const m = message({
    generated: { ...sample, name: "Legacy.xlsx" },
    outputs: [
      { ...sample, id: "hidden", blocked: true, name: "Private.xlsx" },
      second,
      sample,
    ],
  });
  const html = renderToStaticMarkup(createElement(GeneratedFile, { m }));
  expect(outputFile(m)?.id).toBe(second.id);
  expect(outputFiles(m).map((x) => x.id)).toEqual([second.id, sample.id]);
  expect(html).toContain("Datei nicht verfügbar");
  expect(html).not.toMatch(/Legacy|files\/hidden|Private/);
  expect(html.match(/<img/g)).toHaveLength(2);
  expect(html.match(/aria-label="Herunterladen"/g)).toHaveLength(1);
  expect(
    outputFile(message({ generated: sample, outputs: [] })),
  ).toBeUndefined();
  expect(outputFiles(message({ outputs: [sample] }, "running"))).toEqual([]);
});
it("keeps activity and research sources alongside generated files", () => {
  const m = message({
    outputs: [sample, second],
    events: [{ phase: "fetch", text: "Quelle", ms: 5 }],
    sources: [{ title: "Quellenverzeichnis" }],
  });
  const html = renderToStaticMarkup(
    createElement(Answer, { m, edit: vi.fn(), stop: vi.fn(), redo: vi.fn() }),
  );
  expect(html).toContain("generatedFiles");
  expect(html).toContain("Quellenverzeichnis");
  expect(html).toContain("answerHistoryToggle");
  expect(html).toContain("Hilfreich");
  expect(html).toContain("Verwendeter Kontext");
  expect(html).not.toMatch(
    /Vorlesen|Kopieren|Als Markdown speichern|Als Dokument öffnen/,
  );
  expect(html).not.toContain("RAW MODEL RESPONSE");
});
it("renders bounded plain text from the active draft, never the raw answer", () => {
  const meta = {
    generate: "pdf",
    formats: ["pdf", "xlsx", "bad"],
    currentExt: "xlsx",
    draftPreview: {
      title: "Einkauf",
      rows: [
        ["Produkt", "Menge"],
        ["<img>", "3"],
      ],
    },
  };
  const html = renderToStaticMarkup(
    createElement(Answer, {
      m: message(meta, "running"),
      edit: vi.fn(),
      stop: vi.fn(),
      redo: vi.fn(),
    }),
  );
  expect(html).toContain("Einkauf");
  expect(html).toContain('data-format="xlsx"');
  expect(html).toContain("&lt;img&gt;");
  expect(html).not.toMatch(/RAW MODEL RESPONSE|<img|Herunterladen|BAD/);
  expect(
    renderToStaticMarkup(createElement(DraftPreview, { m: message(meta) })),
  ).toBe("");
  expect(
    renderToStaticMarkup(
      createElement(DraftPreview, {
        m: message(
          { ...meta, currentExt: "pdf", draftPreview: { lines: ["Zeile"] } },
          "running",
        ),
      }),
    ),
  ).toContain("Zeile");
});

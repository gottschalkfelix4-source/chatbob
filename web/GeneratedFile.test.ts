import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi, it, expect } from "vitest";
import type { Msg } from "./api";
import GeneratedFile, { FileExcerpt } from "./GeneratedFile";
vi.mock("./api", () => ({
  t: (de: string) => de,
  url: (s: string) => "/api/" + s,
}));
vi.mock("./state", () => ({
  useHub: () => ({ user: { id: "u" }, can: () => true }),
}));
vi.mock("./ui", () => ({ KindIcon: () => null }));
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

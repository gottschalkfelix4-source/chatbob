import { describe, it, expect } from "vitest";
import { templateFields, previewTemplate } from "./templateFields";

const t = (de: string) => de;
describe("Typed reusable prompts", () => {
  it("parses repeated typed fields once and retains unfamiliar source syntax as text", () => {
    const inputs = templateFields(
      "{{Anlass}} {{Anlass}} {{Thema:choice|A| B }} {{Datum:period}} {{Quelle:file}} {{Titel:other}}",
    );
    expect(inputs.map((x) => x.type)).toEqual([
      "text",
      "choice",
      "period",
      "file",
      "text",
    ]);
    expect(inputs[1].options).toEqual(["A", "B"]);
  });
  it("keeps entered values literal and only inserts known placeholders in one pass", () => {
    const values = new Map([
      ["{{A}}", "{{B}}"],
      ["{{B}}", "$&"],
    ]);
    expect(previewTemplate("{{A}} + {{B}} + {{C}}", values, "", {}, t)).toBe(
      "{{B}} + $& + {{C}}",
    );
  });
  it("separates learning prompts and writing attributes", () => {
    const settings = {
      mode: "write",
      tone: "neutral",
      audience: "Schule",
      length: "eine Seite",
      correction: "nur Stil",
    };
    const result = previewTemplate("Text", new Map(), "Markdown", settings, t);
    for (const key of [
      "neutral",
      "Schule",
      "eine Seite",
      "nur Stil",
      "Markdown",
    ])
      expect(result).toContain(key);
    const lesson = previewTemplate(
      "Text",
      new Map(),
      undefined,
      { ...settings, mode: "learn" },
      t,
    );
    expect(lesson).toContain("Übung");
    expect(lesson).not.toContain("nur Stil");
  });
});

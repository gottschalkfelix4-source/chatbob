import { expect, test, vi } from "vitest";
import {
  equationSource,
  sourceFile,
  linkAllowed,
  preserveMathSource,
} from "./markdownCode";
import { codeFenceOpen } from "./AnswerActivity";
vi.mock("./api", () => ({ t: (de: string) => de }));

test("distinguishes fences from inline examples, partial closers and long openings", () => {
  expect(codeFenceOpen("Text ```")).toBe(false);
  expect(codeFenceOpen("   ~~~~python\r\n```\n~~~")).toBe(true);
  expect(codeFenceOpen("~~~~python\n~~~~\n")).toBe(false);
  expect(codeFenceOpen("```py`")).toBe(false);
  expect(codeFenceOpen("```\n```not a closer")).toBe(true);
});
test("renders small explicit equations only and keeps copied delimiters intact", () => {
  const value = "\\frac{3}{4}";
  for (const source of [
    "$$" + value + "$$",
    "$" + value + "$",
    "\\[" + value + "\\]",
    "\\(" + value + "\\)",
  ]) {
    expect(equationSource(source + "\n", "txt")).toBe(value);
    expect(equationSource(source, "python")).toBeUndefined();
  }
  expect(equationSource(value, "txt")).toBeUndefined();
  expect(equationSource(value, "math")).toBe(value);
  for (const source of [
    "=SUM(A1:A5)",
    "\\input{other}",
    "\\href{url}{text}",
    "\\htmlId{h}{t}",
    "\\begin{document}",
    "\\def{x}{y}",
    "\\includegraphics{x}",
    "x".repeat(4097),
  ])
    expect(equationSource(source, "latex")).toBeUndefined();
});
test("preserves original math code instead of replacing its source", () => {
  const code = (...list: string[]) => ({
    tagName: "code",
    properties: { className: ["language-math", ...list] },
  });
  const fenced = code(),
    display = code("math-display"),
    inline = code("math-inline");
  preserveMathSource()({
    children: [
      { tagName: "pre", children: [fenced] },
      { tagName: "pre", children: [display] },
      inline,
    ],
  });
  expect(fenced.properties).toEqual({
    className: ["language-tex"],
    "data-original-language": "math",
  });
  expect(display.properties.className).toContain("language-math");
  expect(inline.properties.className).toContain("language-math");
});
test("keeps local filenames and external links bounded", () => {
  expect(sourceFile("Python")).toBe("code.py");
  expect(sourceFile("../../other")).toBe("code.txt");
  expect(sourceFile("constructor")).toBe("code.txt");
  expect(linkAllowed("https://example.test/Plan?part=2")).toBe(true);
  for (const link of [
    "javascript:alert",
    "https://name@example.test",
    "https://name:pass@example.test",
    "https:\\\\example.test",
    "other",
    "#source-3",
    "//test",
    "https://example.test/\u0007a",
  ])
    expect(linkAllowed(link)).toBe(false);
});

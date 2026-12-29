import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import { Rich, simpleParagraph } from "./Answer";
import { Render } from "./Rich";

vi.mock("./api", () => ({
  t: (v: string) => v,
  url: (v: string) => "/api/" + v,
}));

it.each([
  "Antwort 1246",
  "Die Summe beträgt 523,79 Euro.",
  "Das ist „schön“ – echt!",
  "Heute um 14:36 Uhr?",
  "Schreibweise -- hier; und doppelte  Leerzeichen",
  "Test d'un mot avec l’apostrophe.",
  "答えは正しい",
  "Grüße aus Bu\u0308sum",
  "منزل",
  "Die Antwort lautet 42.",
])(
  "identical paragraph HTML and text in the history shortcut for %s",
  (text) => {
    expect(simpleParagraph(text)).toBe(true);
    const props = { text, outline: true };
    const reference = renderToStaticMarkup(createElement(Render, props));
    expect(renderToStaticMarkup(createElement(Rich, props))).toBe(reference);
    expect(reference).toMatch(/^<div class="prose"><p>[^<]+<\/p><\/div>$/);
  },
);

it.each([
  "",
  " Neue Zeile",
  "Leerzeichen am Ende ",
  "Text\nmit Umbruch",
  "A\tB",
  "    Code mit Einrückung",
  "# Überschrift",
  "1. erster Punkt",
  "42.",
  "1) erster Punkt",
  "- Aufgabe",
  "A\n---",
  "Zitat <i>Inhalt</i>",
  "Text &euro;",
  "Text [1](#source-1)",
  "Text [^1]",
  "Text [Hinweis](https://beispiel.test)",
  "Text https://beispiel.test",
  "Text www.beispiel.test",
  "Text demo@example.test",
  "Text 👍",
  "Text 1️⃣",
  "Text $1+2$",
  "Text _kursiv_",
  "Text **fett**",
  "Text ~~durch~~",
  "Text \\*unverändert\\*",
  "Text " + String.fromCharCode(96) + "Code" + String.fromCharCode(96),
  "A|B",
  "X".repeat(800),
])("keeps the normal Markdown renderer for %s", (text) => {
  expect(simpleParagraph(text)).toBe(false);
});

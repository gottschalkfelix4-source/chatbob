import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import { activityOf, AnswerProgress, codeFenceOpen } from "./AnswerActivity";

vi.mock("./api", () => ({ t: (de: string) => de }));

const status = (meta: object, active = true) =>
  renderToStaticMarkup(createElement(AnswerProgress, { meta, active }));

it.each([
  ["thinking", "Denke nach"],
  ["search", "Durchsuche das Web"],
  ["fetch", "Lade Webseite"],
  ["analyze", "Werte Quellen aus"],
  ["writing", "Schreibt"],
  ["compose", "Verfasst Inhalt"],
  ["build", "Baut Datei"],
  ["preview", "Erstellt Vorschau"],
  ["code", "Schreibt Code"],
  ["edit", "Bearbeitet Datei"],
])(
  "shows the latest reported stage %s without provider content",
  (phase, label) => {
    const view = status({
      events: [
        { phase: "search", text: "Suchlauf 1/1 · privater Suchbegriff", ms: 0 },
        { phase, host: "STADT.EXAMPLE.ORG", text: "privater Eintrag", ms: 40 },
      ],
      reasoning: "privater Modelltext",
    });
    expect(view).toContain('role="status"');
    expect(view).toContain('data-phase="' + phase + '"');
    expect(view).toContain(label);
    expect(view.includes("stadt.example.org")).toBe(phase === "fetch");
    expect(view).not.toContain("privater");
    expect(view).toContain("answerActivityIcon");
  },
);

it("keeps activity labels independent of provider reasoning and arbitrary URLs", () => {
  for (const host of [
    "https://service.test/query?q=123",
    "secret@service.test",
    "service.test:80",
    "domain.test/a",
  ]) {
    const view = status({ events: [{ phase: "fetch", host }] });
    expect(view).toContain("Lade Webseite");
    expect(view).not.toContain("answerActivityHost");
  }
  expect(status({})).toContain("Denke nach");
  expect(status({ edit: true })).toContain("Bearbeitet Datei");
  expect(
    status({ events: [{ phase: "thinking", text: "hidden", ms: 1 }] }, false),
  ).toBe("");
  expect(
    status({ events: [{ type: "reasoning", text: "hidden", ms: 1 }] }, false),
  ).toBe("");
});

it("preserves historical research status and removes the live region before streaming", () => {
  const old = {
    events: [{ text: "Originalseite prüfen · example.test", ms: 20 }],
  };
  expect(activityOf(old)).toEqual({ phase: "fetch", host: "example.test" });
  expect(activityOf({ events: [{ text: "Suchlauf 2/4 · query" }] })).toEqual({
    phase: "search",
  });
  expect(activityOf({ events: [{ packet: { sources: [{}] } }] })).toEqual({
    phase: "analyze",
  });
  const history = status(old, false);
  expect(history).toContain("Aktivität · 1");
  expect(history).not.toContain('role="status"');
  expect(history).not.toContain("answerActivityIcon");
  expect(status({}, false)).toEqual("");
});

it("lets the active generation stage supersede research and recognizes streamed code", () => {
  const events = [{ phase: "fetch", host: "example.test" }];
  for (const phase of [
    "compose",
    "build",
    "preview",
    "code",
    "edit",
    "writing",
  ]) {
    expect(activityOf({ phase, events })).toEqual({ phase });
  }
  expect(activityOf({ phase: "writing", events }, true)).toEqual({
    phase: "code",
  });
  const ticks = String.fromCharCode(96).repeat(3);
  expect(codeFenceOpen("Text\n" + ticks + "ts\nlet a = 1;")).toBe(true);
  expect(codeFenceOpen(ticks + "js\nconst a=1;\n" + ticks)).toBe(false);
  expect(codeFenceOpen("~~~~js\n~~~\n")).toBe(true);
  expect(codeFenceOpen("Kein Block " + ticks + "js")).toBe(false);
});

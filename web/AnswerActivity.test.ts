import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import {
  activityOf,
  AnswerProgress,
  codeFenceOpen,
  ActivitySteps,
  timelineOf,
} from "./AnswerActivity";

const language = vi.hoisted(() => ({ en: false }));
vi.mock("./api", () => ({
  t: (de: string, en: string) => (language.en ? en : de),
}));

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
  ["save", "Speichert Datei"],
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
const expanded = (meta: object, active = false) =>
  renderToStaticMarkup(
    createElement(ActivitySteps, {
      steps: timelineOf(meta).steps,
      current: active ? activityOf(meta) : undefined,
    }),
  );

it("shows only actual job phases and measures consecutive durations from server offsets", () => {
  const meta = {
    steps: [
      { phase: "thinking", ms: 100 },
      { phase: "code", ms: 450 },
      { phase: "compose", ext: "xlsx", ms: 1450 },
      { phase: "build", ext: "xlsx", ms: 1650 },
      { phase: "preview", ext: "xlsx", ms: 1650 },
      { phase: "save", ext: "xlsx", ms: 2050 },
    ],
    durationMs: 3300,
  };
  expect(timelineOf(meta).steps.map((step) => step.duration)).toEqual([
    350, 1000, 200, 0, 400, 1250,
  ]);
  const collapsed = status(meta, false);
  expect(collapsed).toContain("Aktivität · 6");
  expect(collapsed).toContain("3,3 s");
  expect(collapsed).toContain('aria-expanded="false"');
  expect(collapsed).not.toContain('role="status"');
  const view = expanded(meta);
  expect(view).toContain("XLSX");
  expect(view).toContain("Speichert Datei");
  expect(view).toContain("1,3 s");
  expect(view).not.toContain("Durchsuche das Web");
  expect(view).not.toContain("aria-current");
});

it("renders allowlisted details without queries, model messages, filenames, URLs or legacy events", () => {
  const meta = {
    events: [
      { phase: "fetch", host: "private.example", text: "private", ms: 0 },
    ],
    steps: [
      { phase: "private", ms: 0 },
      {
        phase: "search",
        ms: 5,
        host: "private.example",
        ext: "xlsx",
        query: "private",
      },
      { phase: "fetch", ms: 20, host: "STADT.EXAMPLE.ORG", text: "private" },
      { phase: "fetch", ms: 30, host: "https://private.example/path" },
      { phase: "fetch", ms: 40, host: "private@example.org" },
      {
        phase: "analyze",
        ms: 45,
        host: "private.example",
        reasoning: "private",
      },
      { phase: "edit", ms: 50, host: "private.example", ext: "private.xlsx" },
      { phase: "build", ms: 60, ext: "pptx" },
      { phase: "save", ms: 80, ext: "pdf", text: "private" },
    ],
    currentExt: "DOCX",
  };
  const rows = timelineOf(meta).steps;
  expect(rows).toHaveLength(8);
  expect(JSON.stringify(rows)).not.toContain("private");
  const history = expanded(meta, true);
  expect(history).toContain("stadt.example.org");
  expect(history).toContain("PPTX");
  expect(history).toContain("PDF");
  expect(history).not.toContain("XLSX");
  expect(history).not.toContain("private");
  expect(history.match(/aria-current="step"/g)).toHaveLength(1);
  expect(history).toContain("+80 ms");
  expect(status(meta)).toContain("DOCX");
  expect(status(meta)).not.toContain("private");
  expect(status({ ...meta, phase: "fetch" })).not.toContain("private");
});

it("labels only delimited thinking time, separate from queue, tools, typing and total", () => {
  const steps = [
    { phase: "thinking", ms: 7200 },
    { phase: "writing", ms: 56900 },
    { phase: "code", ms: 58700 },
  ];
  const meta = { steps, durationMs: 105900 };
  const compact = status(meta, false);
  expect(compact).toContain("50s nachgedacht");
  expect(compact).not.toContain("106s nachgedacht");
  expect(compact).not.toContain("lucide-activity");
  expect(compact).toContain("lucide-chevron-right");
  expect(compact).toContain("1 min 46 s");
  expect(compact).toContain("Aktivität · 3");
  expect(
    status(
      {
        ...meta,
        steps: [
          { phase: "thinking", ms: 0 },
          { phase: "writing", ms: 1000 },
        ],
      },
      false,
    ),
  ).toContain("1s nachgedacht");
  language.en = true;
  try {
    expect(status(meta, false)).toContain("Thought for 50s");
  } finally {
    language.en = false;
  }
});
it("never labels total duration or incomplete, malformed or pruned steps as thinking", () => {
  const first = { phase: "thinking", ms: 500 };
  const last = { phase: "writing", ms: 10000 };
  for (const steps of [
    [first],
    [first, { phase: "writing", ms: 1499 }],
    [first, { phase: "unknown", ms: 980 }, last],
    [
      first,
      ...Array.from({ length: 95 }, (_, i) => ({
        phase: "writing",
        ms: 10000 + i,
      })),
    ],
    [last, first],
  ]) {
    const html = status({ steps, durationMs: 105000 }, false);
    expect(html).toContain("Antwortdetails");
    expect(html).not.toContain("nachgedacht");
  }
  expect(status({ steps: [first, last], durationMs: 42 }, false)).not.toContain(
    "nachgedacht",
  );
  expect(
    status({ steps: [{ phase: "search", ms: 0 }], durationMs: 105000 }, false),
  ).toContain("Im Web gesucht");
  expect(
    status({ steps: [{ phase: "build", ms: 0 }], durationMs: 105000 }, false),
  ).toContain("Dateierstellung");
  expect(
    status({ steps: [{ phase: "save", ms: 0 }], outputs: [{}, {}] }, false),
  ).toContain("Dateien erstellt");
});

it("ignores malformed offsets and avoids invented durations on unfinished or interrupted steps", () => {
  const meta = {
    steps: [
      null,
      {},
      { phase: "save", ms: -1 },
      { phase: "code", ms: NaN },
      { phase: "search", ms: "12" },
      { phase: "writing", ms: Infinity },
      { phase: "search", ms: 20 },
      { phase: "compose", ms: 5 },
      { phase: "fetch", ms: 55, host: "city.example" },
    ],
    durationMs: 43,
  };
  expect(timelineOf(meta)).toEqual({
    steps: [
      { phase: "search", ms: 20, duration: 35 },
      { phase: "fetch", ms: 55, host: "city.example" },
    ],
    total: undefined,
  });
  expect(status(meta)).toContain("city.example");
  expect(expanded(meta)).toContain("+55 ms");
  expect(expanded(meta)).not.toContain("aria-current");
  expect(status({ steps: [{ phase: "unknown", ms: 0 }] }, false)).toEqual("");
});

it("sanitizes older research records and keeps their separate timing origin", () => {
  const meta = {
    events: [
      { text: "Suchlauf 1/1 · private", ms: 0 },
      { text: "Originalseite prüfen · legacy.example", ms: 40 },
      { text: "private", ms: 50 },
      { text: "private", phase: "analyze", ms: 100 },
      { text: "private", phase: "thinking", ms: 110 },
    ],
    durationMs: 68000,
  };
  expect(timelineOf(meta).steps).toHaveLength(3);
  const old = expanded(meta);
  expect(old).toContain("legacy.example");
  expect(old).toContain("+100 ms");
  expect(old).not.toContain("private");
  expect(status(meta, false)).not.toContain("1 min");
});

it("localizes active phases, elapsed times and completion history", () => {
  language.en = true;
  try {
    const meta = {
      steps: [
        { phase: "build", ms: 0, ext: "docx" },
        { phase: "save", ms: 1520, ext: "docx" },
      ],
      durationMs: 62980,
    };
    expect(status(meta)).toContain("Saving file");
    expect(status(meta, false)).toContain("Activity · 2");
    expect(status(meta, false)).toContain("1 min 3 s");
    expect(expanded(meta)).toContain("1.5 s");
    expect(expanded(meta)).toContain("Started at 1.5 s");
  } finally {
    language.en = false;
  }
});

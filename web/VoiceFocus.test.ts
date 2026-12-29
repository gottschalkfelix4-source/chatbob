import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi, it, expect } from "vitest";
import { Context, type Hub } from "./state";
import type { Msg } from "./api";
import VoiceFocus, { conversation } from "./VoiceFocus";

vi.mock("./api", () => ({ t: (de: string) => de }));
const question: Msg = {
  id: "q",
  text: "Wie hoch ist der Umsatz?",
  state: "done",
  role: "user",
  chat: "c",
  model: "m",
  owner: "u",
  seq: 1,
  meta: {},
  created: 0,
};
const answer: Msg = {
  ...question,
  id: "a",
  parent: "q",
  role: "assistant",
  text: "42 Euro.\n|Vertrauliche Tabelle|\nSiehe https://example.org",
};
it("links only authorized message pairs of this owner and branch", () => {
  const pointers = [{ id: "a", heard: 4 }, { id: "absent" }];
  for (const path of [
    [question],
    [answer],
    [question, { ...answer, owner: "b" }],
    [{ ...question, owner: "b" }, answer],
    [question, { ...answer, chat: "other" }],
    [question, { ...answer, state: "restricted" }],
  ])
    expect(conversation(pointers, path, "u")).toEqual([]);
  const [pair] = conversation(pointers, [question, answer], "u");
  expect(pair.heard).toBe(4);
  expect(pair.text).toContain("42 Euro");
  expect(pair.text).not.toMatch(/Tabelle|example/);
});
it("never displays converter operations as spoken content", () => {
  for (const meta of [
    { generate: "xlsx" },
    { edit: true },
    { generated: { blocked: true } },
    { outputs: [{}] },
  ]) {
    const [pair] = conversation(
      [{ id: "a" }],
      [question, { ...answer, meta }],
      "u",
    );
    expect(pair.text).toBe("");
    expect(pair.file).toBe(true);
  }
});
it("limits the session index to 30 turns and respects the initial playback bound", () => {
  const answers = Array.from({ length: 35 }, (_, i) => ({
    ...answer,
    id: String(i),
    meta: { heard: 0 },
  }));
  const rows = conversation(
    answers.map((m) => ({ id: m.id })),
    [question, ...answers],
    "u",
  );
  expect(rows).toHaveLength(30);
  expect(rows[0].answer.id).toBe("5");
  expect(rows[0].heard).toBe(0);
});
it("distinguishes partial captions, escaped user text, and local-only mode", () => {
  const value = {
    user: { id: "u" },
    local: true,
    catalog: { models: [{ id: "m", name: "Modell" }] },
    model: "m",
  } as unknown as Hub;
  const html = renderToStaticMarkup(
    createElement(
      Context.Provider,
      { value },
      createElement(VoiceFocus, {
        orb: createElement("span", { className: "voiceOrb" }),
        mode: "talk",
        state: "listen",
        input: "partial",
        caption: "<img>",
        manual: false,
        muted: false,
        speaker: true,
        paused: false,
        preview: true,
        interrupted: false,
        speaking: false,
        history: [],
        attachments: [],
        jump: vi.fn(),
      }),
    ),
  );
  expect(html).toContain("vorläufig");
  expect(html).toContain("voiceOrb");
  expect(html).toContain("Nur lokal");
  expect(html).toContain("&lt;img&gt;");
  expect(html).not.toContain("<img");
});

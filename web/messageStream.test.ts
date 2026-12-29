import { expect, test } from "vitest";
import type { Chat, Msg } from "./api";
import { appendPart, reconcileChat } from "./messageStream";
import { markdownBlocks } from "./markdownBlocks";

const first: Msg = {
  id: "answer",
  chat: "room",
  parent: "question",
  owner: "account",
  role: "assistant",
  text: "Montag",
  model: "lab",
  state: "running",
  meta: {},
  created: 12,
  seq: 4,
};
const second = { ...first, seq: 5, text: "Montag, Dienstag" };
const room = (...messages: Msg[]): Chat => ({
  id: "room",
  kind: "chat",
  name: "Woche",
  rev: 1,
  updated: 11,
  owner: "account",
  local: true,
  editable: true,
  meta: {},
  messages,
});

test("a late history response cannot roll back streaming text or restore a removed branch", () => {
  const removed = { ...first, id: "old" };
  const fresh = { ...first, id: "new", role: "user", text: "Weiter?" };
  const snapshot = {
    ...room({ ...first }, fresh),
    name: "Neuer Titel",
    editable: false,
  };
  const chat = reconcileChat(
    snapshot,
    room(first, removed),
    room(second, removed),
  );
  expect(chat.messages).toEqual([second, fresh]);
  expect(chat.name).toBe("Neuer Titel");
  expect(chat.editable).toBe(false);
  expect(snapshot.messages[0].seq).toBe(4);
});

test("a stopped or finished answer stays terminal when a prior fetch is still running", () => {
  for (const state of ["stopped", "interrupted", "done", "failed"]) {
    const finished = { ...second, state };
    expect(
      reconcileChat(room(first), room(first), room(finished)).messages[0],
    ).toBe(finished);
  }
  const complete = { ...second, state: "done", text: "Geprüft" };
  expect(
    reconcileChat(room(complete), room(first), room(second)).messages[0],
  ).toBe(complete);
});

test("redaction wins in either order, even at equal sequence, until a fresh request", () => {
  for (const state of ["restricted", "interrupted"]) {
    const masked = { ...first, state, text: "", meta: {} };
    expect(
      reconcileChat(room(masked), room(first), room(second)).messages[0],
    ).toBe(masked);
    expect(
      reconcileChat(room(first), room(first), room(masked)).messages[0],
    ).toBe(masked);
    const after = room(masked);
    expect(reconcileChat(room(second), after, after).messages[0]).toBe(second);
  }
});

test("updates never cross account, origin, chat, source or message boundaries", () => {
  const base = room(first);
  for (const change of [
    { owner: "another" },
    { role: "user" },
    { chat: "different" },
    { model: "different" },
    { id: "different" },
    { created: 13 },
    { parent: "other" },
  ]) {
    expect(reconcileChat(base, base, room({ ...second, ...change }))).toEqual(
      base,
    );
  }
  for (const change of [
    { owner: "another" },
    { id: "other" },
    { kind: "snapshot" },
  ]) {
    expect(reconcileChat(base, base, { ...room(second), ...change })).toBe(
      base,
    );
  }
  expect(reconcileChat(base, base, undefined)).toBe(base);
  const fresh = { ...first, seq: 8, text: "Montag bis Freitag" };
  expect(reconcileChat(room(fresh), base, room(second)).messages[0]).toBe(
    fresh,
  );
});

test("appends only to an exact base, discards replays and requests a snapshot on gaps", () => {
  const initial = { id: "m", seq: 10, text: "Grü", state: "running" } as Msg;
  const frame = { id: "m", base: 10, seq: 13, append: "ße 🌍" };
  const msg = appendPart(initial, frame)!;
  expect(msg.text).toBe("Grüße 🌍");
  expect(initial.text).toBe("Grü");
  expect(appendPart(msg, frame)).toBe(msg);
  expect(appendPart(initial, { ...frame, base: 11 })).toBeNull();
  expect(appendPart(initial, { ...frame, id: "other" })).toBeNull();
  expect(appendPart(undefined, frame)).toBeNull();
  expect(appendPart({ ...initial, state: "restricted" }, frame)).toBeNull();
});

test("stable Markdown boundaries keep blank lines in source, lists and math", () => {
  for (const fence of ["```", "~~~~", "$$"]) {
    const source = fence + "\nfirst\n\nsecond\n" + fence + "\n\n";
    const text = source + "1. Nachricht\n\n2. Antwort\n\n## Weiter\n\nSchluss";
    const parts = markdownBlocks(text, 4);
    expect(parts.join("")).toBe(text);
    expect(parts[0]).toBe(source);
    expect(parts[1]).toBe("1. Nachricht\n\n2. Antwort\n\n");
    expect(markdownBlocks(text + "!", 4).slice(0, -1)).toEqual(
      parts.slice(0, -1),
    );
  }
});

import { expect, it } from "vitest";
import { initialModelKind, localModelId } from "./connectionImport";

const model = { id: localModelId, kind: "unknown" };

it("recognizes the pinned model only in an explicit local setup", () => {
  expect(initialModelKind(model, false)).toBeUndefined();
  expect(initialModelKind(model, true)).toBe("bundled");
  expect(initialModelKind({ ...model, id: "another" }, true)).toBeUndefined();
  const chat = { ...model, kind: "chat" };
  expect(initialModelKind(chat, true)).toBe("bundled");
  expect(initialModelKind(chat, false)).toBe("chat");
  expect(initialModelKind({ ...chat, id: "another" }, true)).toBeUndefined();
});

it("respects capability conflicts and explicit non-chat types", () => {
  for (const local of [false, true]) {
    expect(
      initialModelKind({ ...model, kind: "chat", kindConflict: true }, local),
    ).toBeUndefined();
    for (const kind of ["embedding", "stt", "tts", "rerank"]) {
      expect(initialModelKind({ ...model, kind }, local)).toBeUndefined();
    }
  }
});

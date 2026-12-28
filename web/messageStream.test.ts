import { expect, test } from "vitest";
import type { Msg } from "./api";
import { appendPart } from "./messageStream";
import { markdownBlocks } from "./markdownBlocks";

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

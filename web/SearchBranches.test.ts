import { describe, expect, it } from "vitest";
import type { Msg } from "./api";
import { descend, lineage, siblingsFor } from "./state";
import { appendPart } from "./messageStream";

function msg(id: string, parent?: string, role = "assistant"): Msg {
  return {
    id,
    parent,
    role,
    chat: "log",
    owner: "test",
    seq: 0,
    state: "done",
    model: "m",
    text: "",
    meta: {},
    created: 0,
  };
}

describe("search and branch navigation", () => {
  it("selects the most recent child independently of sibling role and source order", () => {
    const question = msg("q", undefined, "user"),
      left = msg("left", "q"),
      right = msg("right", "q"),
      child = msg("follow", "left", "user"),
      extra = msg("correction", "q", "user");
    const list = [question, left, child, right, extra];
    expect(siblingsFor(list, right)).toEqual({
      siblings: ["left", "right"],
      idx: 1,
    });
    expect(siblingsFor(list, extra)).toEqual({
      siblings: ["correction"],
      idx: 0,
    });
    expect(descend(list, "q")).toBe("correction");
    expect(descend(list, "left")).toBe("follow");
    expect(descend(list, "missing")).toBe("missing");
    expect(lineage(list, "follow")).toEqual([question, left, child]);
    expect(siblingsFor(list, msg("missing"))).toEqual({
      siblings: ["missing"],
      idx: 0,
    });
  });
  it("keeps immutable stream snapshots independent when reconnecting and appending a new branch", () => {
    const answer = { ...msg("old", "q"), state: "running", text: "Erster" };
    const old = Object.freeze([msg("q", undefined, "user"), answer]);
    expect(descend(old, "q")).toBe("old");
    const next = appendPart(answer, {
      id: answer.id,
      seq: 1,
      base: 0,
      append: " Teil",
    })!;
    const streamed = Object.freeze([old[0], next]);
    const fresh = Object.freeze([...streamed, msg("new", "q")]);
    expect(siblingsFor(streamed, next)).toEqual({ siblings: ["old"], idx: 0 });
    expect(siblingsFor(fresh, next)).toEqual({
      siblings: ["old", "new"],
      idx: 0,
    });
    expect(descend(fresh, "q")).toBe("new");
    expect(descend(old, "q")).toBe("old");
    expect(old[1].text).toBe("Erster");
  });
  it("does not loop on malformed cyclic imports", () => {
    const a = msg("first", "third"),
      b = msg("second", "first"),
      c = msg("third", "second");
    expect(descend([a, b, c], "first")).toBe("third");
    expect(lineage([a, b, c], "first")).toHaveLength(3);
  });
  it("looks at each parent a bounded number of times across 12,000 rendered rows", () => {
    let reads = 0;
    const list = Object.freeze(
      Array.from({ length: 12000 }, (_, i) => ({
        ...msg(String(i)),
        get parent() {
          reads++;
          return i ? String(i - 1) : undefined;
        },
      })),
    );
    expect(descend(list, "0")).toBe("11999");
    let members = 0;
    for (const item of list) members += siblingsFor(list, item).siblings.length;
    expect(members).toBe(list.length);
    expect(reads).toBeLessThanOrEqual(4 * list.length);
  });
});

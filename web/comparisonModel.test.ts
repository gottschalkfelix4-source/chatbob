import { describe, it, expect } from "vitest";
import type { Msg, Model } from "./api";
import {
  comparisonFor,
  comparisonTotals,
  permittedModels,
  canContinue,
} from "./comparisonModel";

function result(id: string, model: string, fields: Partial<Msg> = {}): Msg {
  return {
    id,
    owner: "me",
    chat: "chat",
    parent: "question",
    role: "assistant",
    seq: 0,
    text: "Ergebnis",
    state: "done",
    model,
    created: 0,
    meta: { comparison: "run" },
    ...fields,
  };
}
const a = result("1", "m"),
  b = result("2", "n");
describe("comparison membership and continuation", () => {
  it("selects only this explicit run on the same personal question", () => {
    const all = [
      a,
      b,
      result("3", "p", { owner: "other" }),
      result("4", "p", { chat: "another" }),
      result("5", "p", { parent: "q" }),
      result("6", "p", { role: "user" }),
      result("7", "p", { meta: {} }),
      result("8", "p", { meta: { comparison: "retry" } }),
      result("9", "p", { state: "restricted" }),
    ];
    expect(comparisonFor(all, b, "me")).toEqual([a, b]);
    expect(comparisonFor(all, b, "other")).toEqual([]);
    expect(comparisonFor(all, all[6], "me")).toEqual([]);
    expect(comparisonFor(all, all[8], "me")).toEqual([]);
  });
  it("does not turn matching or unlabelled retries into a comparison", () => {
    expect(comparisonFor([a, { ...b, model: a.model }], a, "me")).toEqual([]);
    expect(
      comparisonFor(
        [a, b].map((m) => ({ ...m, meta: {} })),
        a,
        "me",
      ),
    ).toEqual([]);
    expect(
      comparisonFor(
        [a, b, result("3", "p"), result("4", "o"), result("5", "s")],
        a,
        "me",
      ),
    ).toEqual([]);
  });
  it("requires nonempty completed or interrupted replies and respects local mode", () => {
    for (const state of ["failed", "restricted", "waiting", "running"])
      expect(canContinue({ ...b, state })).toBe(false);
    expect(canContinue({ ...b, text: "  " })).toBe(false);
    expect(canContinue({ ...b, state: "interrupted" })).toBe(true);
    const models = [
      { id: "1", external: true },
      { id: "2", external: false },
    ] as Model[];
    expect(permittedModels(models, true)).toEqual([models[1]]);
    expect(permittedModels(models, false)).toEqual(models);
  });
  it("keeps currencies separate, identifies estimates and preserves zero prices", () => {
    const cost = (
      amount: number | null,
      currency = "EUR",
      measured = true,
    ) => ({
      ...a,
      meta: { usage: { cost: amount }, origin: { currency }, measured },
    });
    const report = comparisonTotals([
      cost(0),
      cost(1, "CHF"),
      cost(3, "CHF", false),
      cost(null),
      { ...b, state: "running" },
    ]);
    expect(Array.from(report.totals)).toEqual([
      ["EUR", 0],
      ["CHF", 4],
    ]);
    expect(report).toMatchObject({ unknown: 1, pending: 1, estimated: true });
  });
});

import { describe, expect, it, vi } from "vitest";
import type { Item, Ref } from "./api";
import { bindSave, pendingSave } from "./officeImportSlot";

const doc: Ref = { id: "word", rev: 2, name: "Auftrag.docx" };
const saved: Item = {
  ...doc,
  owner: "a",
  updated: 1,
  local: true,
  kind: "file",
  actions: ["use"],
  rev: 3,
  meta: { ext: "docx" },
};
describe("Speichern und aktive Anhänge", () => {
  it("bindet nur die folgende Version derselben Datei und Sitzung", () => {
    const apply = vi.fn(() => true);
    const release = bindSave("a", doc, [doc], apply);
    const go = pendingSave("a", doc)!;
    expect(pendingSave("b", doc)).toBeUndefined();
    expect(pendingSave("a", { ...doc, rev: 1 })).toBeUndefined();
    for (const override of [
      { id: "copy" },
      { rev: 4 },
      { actions: ["view"] },
    ]) {
      expect(go({ ...saved, ...override })).toBe(false);
    }
    expect(go(saved)).toBe(true);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(doc, saved);
    release?.();
  });
  it("löst keine Änderung in einem anderen Zweig aus, auch bei erneutem Öffnen", () => {
    const apply = vi.fn(() => true);
    const release = bindSave("a", doc, [doc], apply);
    const first = pendingSave("a", doc)!;
    const second = bindSave("a", doc, [doc], apply);
    release?.();
    expect(first(saved)).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(pendingSave("a", doc)?.(saved)).toBe(true);
    second?.();
    expect(pendingSave("a", doc)).toBeUndefined();
  });
  it("lässt genaue Bezüge, Quellen, Vorschläge und alte Stände stehen", () => {
    for (const override of [
      { anchor: "P2" },
      { source: true },
      { proposal: "test" },
      { rev: 1 },
    ]) {
      expect(
        bindSave("a", doc, [{ ...doc, ...override }], () => true),
      ).toBeUndefined();
    }
    for (const override of [
      { source: true },
      { proposal: "test" },
      { rev: 3 },
    ]) {
      expect(
        bindSave("a", { ...doc, ...override }, [doc], () => true),
      ).toBeUndefined();
    }
  });
});

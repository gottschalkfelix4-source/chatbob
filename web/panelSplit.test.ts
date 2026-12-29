import { afterEach, expect, it, vi } from "vitest";
import { savedSplit, storeSplit, panelSplit } from "./panelSplit";

afterEach(() => vi.unstubAllGlobals());

it.each([
  [900, 55],
  [1180, 55],
  [1660, 55],
  [2300, 66],
  [3600, 72],
])("uses a readable starting width on a %i px canvas", (width, expected) => {
  const panel = panelSplit(width);
  expect(panel.portion).toBe(expected);
  for (const n of [-1, 0, 32, 54, 72, 99, 110]) {
    const portion = panel.clamp(n);
    expect((portion * width) / 100).toBeGreaterThanOrEqual(459);
    expect(((100 - portion) * width) / 100 - 7).toBeGreaterThanOrEqual(379);
    expect(panelSplit(width, n).portion).toBe(portion);
  }
});

it("retains a device choice across temporary narrowing, and resets to automatic on Home", () => {
  const data = new Map<string, string>([["bob.split", "64"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  expect(panelSplit(900, savedSplit()).portion).toBeLessThan(64);
  expect(panelSplit(1180, savedSplit()).portion).toBe(64);
  storeSplit(62.5);
  expect(panelSplit(2300, savedSplit()).portion).toBe(62.5);
  storeSplit();
  expect(savedSplit()).toBeUndefined();
  expect(panelSplit(2300, savedSplit()).portion).toBe(66);
  for (const bad of ["", "NaN", "Infinity", "0", "100", "-20"]) {
    data.set("bob.split", bad);
    expect(savedSplit()).toBeUndefined();
  }
});

it("keeps resize and reset usable if the browser blocks storage", () => {
  const deny = () => {
    throw new Error("storage denied");
  };
  vi.stubGlobal("localStorage", {
    getItem: deny,
    setItem: deny,
    removeItem: deny,
  });
  expect(savedSplit()).toBeUndefined();
  expect(() => storeSplit(57)).not.toThrow();
  expect(() => storeSplit()).not.toThrow();
});

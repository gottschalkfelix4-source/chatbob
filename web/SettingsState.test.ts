import { it, expect } from "vitest";
import {
  editPreference,
  resetPreferences,
  profilePatch,
  previewPreferences,
  matchesSetting,
  modelDefault,
} from "./SettingsState";

it("returns to inheritance without sending unrelated or protected values", () => {
  const saved = {
    theme: "dark",
    speed: 2,
    zone: "UTC",
    name: "Beispiel",
    instructions: "nicht kopieren",
    historySearch: true,
  };
  const edits = resetPreferences({}, saved, "profile");
  expect(profilePatch(edits)).toEqual({
    reset: ["theme", "zone"],
    expected: { theme: "dark", zone: "UTC" },
  });
  expect(previewPreferences(saved, edits)).toEqual({
    speed: 2,
    name: "Beispiel",
    instructions: "nicht kopieren",
    historySearch: true,
  });
  expect(saved.theme).toBe("dark");
});

it("tracks the first version until a field is reverted", () => {
  const first = editPreference({}, { theme: "dark" }, "theme", "system");
  const second = editPreference(first, { theme: "light" }, "theme", "light");
  expect(second.theme.before).toBe("dark");
  expect(editPreference(second, { theme: "light" }, "theme", "dark")).toEqual(
    {},
  );
  expect(profilePatch(editPreference({}, {}, "lang", "en"))).toEqual({
    lang: "en",
    expected: { lang: null },
  });
});

it("supports umlauts and multiword search in either order", () => {
  expect(matchesSetting("oeffentlich", "Öffentliche Textlinks")).toBe(true);
  expect(matchesSetting("offentlich", "Öffentliche Textlinks")).toBe(true);
  expect(matchesSetting("einheiten profil", "Profil", "Einheiten")).toBe(true);
  expect(matchesSetting("MFA", "Profil", "Sprache")).toBe(false);
  expect(matchesSetting("...", "test")).toBe(false);
});

it("uses the highest available priority without fabricating model access", () => {
  const u = {
    defaults: { model: "group" },
    groups: [{ name: "Redaktion", provides: ["model"] }],
  };
  const models = [{ id: "first" }, { id: "group" }, { id: "me" }];
  expect(modelDefault(u, models, { model: "me" }).effective?.id).toBe("me");
  expect(modelDefault(u, models, { model: "denied" }).effective?.id).toBe(
    "group",
  );
  expect(modelDefault(u, models.slice(0, 1), {}).effective?.id).toBe("first");
  expect(modelDefault(u, [], {}).effective).toBeUndefined();
});

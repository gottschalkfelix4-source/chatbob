import type { Model, Obj, User } from "./api";

export type PreferenceChange = { before: unknown; next: unknown };
export type Changes = Record<string, PreferenceChange>;

// Missing keys inherit their effective values. Null is a draft marker only.
export function editPreference(
  changes: Changes,
  saved: Obj,
  key: string,
  value: unknown,
): Changes {
  const next = { ...changes };
  const before = Object.hasOwn(changes, key)
    ? changes[key].before
    : (saved[key] ?? null);
  if (before === value) delete next[key];
  else next[key] = { before, next: value };
  return next;
}

export function previewPreferences(saved: Obj, changes: Changes) {
  const draft = { ...saved };
  for (const [k, v] of Object.entries(changes)) {
    if (v.next === null) delete draft[k];
    else draft[k] = v.next;
  }
  return draft;
}

export function profilePatch(changes: Changes) {
  const update: Obj = {},
    expected: Obj = {},
    reset: string[] = [];
  for (const [key, change] of Object.entries(changes)) {
    expected[key] = change.before;
    if (change.next === null) reset.push(key);
    else update[key] = change.next;
  }
  if (reset.length) update.reset = reset;
  if (Object.keys(expected).length) update.expected = expected;
  return update;
}

export const sharedDefaults: Record<string, string[]> = {
  profile: [
    "theme",
    "lang",
    "locale",
    "zone",
    "startOfWeek",
    "units",
    "greet",
    "ctrlEnter",
    "autoOpen",
  ],
  answers: ["answerLanguage", "model", "mode", "web", "params"],
  voice: [
    "voice",
    "speechLang",
    "speed",
    "threshold",
    "silence",
    "push",
    "voiceReview",
    "voicePreview",
  ],
};

export function resetPreferences(
  changes: Changes,
  saved: Obj,
  tab: string,
): Changes {
  return (sharedDefaults[tab] || []).reduce(
    (edited, k) => editPreference(edited, saved, k, null),
    changes,
  );
}

export function modelDefault<M extends Pick<Model, "id">>(
  user: Pick<User, "groups" | "defaults">,
  models: M[],
  prefs: Obj,
) {
  const group = user.groups.find((g) => g.provides?.includes("model"));
  const preferred = models.find((m) => m.id === prefs.model);
  const inherited = models.find((m) => m.id === user.defaults.model);
  const effective = preferred || inherited || models[0];
  return { effective, inherited, group, preferred };
}

// A settings search only indexes fixed interface text. Never inspect values,
// device names, model IDs or a user's own notes to generate suggestions.
function normalized(value: string) {
  return value
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function matchesSetting(query: string, ...labels: string[]) {
  const input = normalized(query);
  if (!input && query.trim()) return false;
  const haystack = normalized(labels.join(" "));
  const de = haystack.replace(/([aou])e/g, "$1");
  return input
    .split(/\s+/)
    .every(
      (word) =>
        haystack.includes(word) || de.includes(word.replace(/([aou])e/g, "$1")),
    );
}

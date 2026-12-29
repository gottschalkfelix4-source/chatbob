import { describe, expect, it } from "vitest";
import type { Msg } from "./api";
import { editTarget, readTarget, wantsEdit } from "./fileFollowUp";
import { spokenTarget } from "./officeSelection";

describe("Work on the generated Excel file", () => {
  it.each([
    "Mach mal aus der Menge für Papier 15",
    "Bei Papier bitte die Menge auf 18 setzen",
    "Kannst du in der Excel die Menge für Papier auf 15 ändern?",
    "Füll die mal mit 10 Beispielkunden aus",
    "könntest du das bitte abändern?",
    "Erhöhe die Preise um 10 %",
    "Und jetzt passe noch die Namen an",
    "Korrigiere A2",
    "In B2 soll 20 stehen",
    "B2 bitte auf 12",
    "Bitte noch zehn weitere Kunden",
    "10 mehr",
    "Noch 2 Kunden",
    "Da fehlt eine Zeile",
    "Füge eine Spalte Telefon hinzu",
    "Kannst du die Excel mit einer Spalte erweitern?",
    "Jetzt die E-Mail beim ersten Kunden ergänzen",
    "Änder das bitte",
    "Please add two more rows",
    "Can you set B2 to 15?",
    "Change the price to 5",
    "Enter 4 in A2",
    "Ergänze die fehlende Telefonnummer beim ersten Kunden",
    "Mach den Preis von Papier auf 20",
    "Schreib noch in B2 den Wert 5",
    "Kannst du da noch die Spalte Farbe einfügen?",
  ])("%s", (text) => expect(wantsEdit(text, "xlsx")).toBe(true));
  it.each([
    "Wie viele Kunden fehlen noch?",
    "Wie kann ich die Menge für Papier ändern?",
    "Zeig mir, wie ich eine Spalte hinzufüge",
    "Kannst du mir erklären, wie das geht?",
    "Was hat sich geändert?",
    "Wird die Tabelle geändert?",
    "Bitte nichts ändern",
    "Bitte die Tabelle nicht ändern",
    "Bitte ändere die Tabelle nicht.",
    "Passe den Preis bitte nicht an.",
    "Erhöhe B2 jetzt nicht um 5 %",
    "Füge die Zeilen nicht hinzu.",
    "Korrigiere das nicht mehr.",
    "Lass die Excel unverändert",
    "Danke, was ist noch offen?",
    "Ändere mein Passwort",
    "Schreib mir eine E-Mail",
    "Kannst du meinen Text ändern?",
    "Erstelle eine neue Excel",
    "Mach mir noch eine Excel mit 10 Kunden",
    "Schreib Code zum Ändern der Tabelle",
    "Nur im Chat antworten, mach aus B2 eine 5",
    "Wofür steht „Füge eine Spalte hinzu“?",
    "Bitte als PDF exportieren",
    "Könntest du bitte prüfen ob Zeilen fehlen?",
    "Please explain how to edit B2",
    "Create another spreadsheet with more rows",
    "Don't change the quantity",
    "Ich brauche noch Hilfe",
    "Ich habe eine Frage zu dem Eintrag",
    "Wie fülle ich die Vorlage aus?",
  ])("plain chat – %s", (text) => expect(wantsEdit(text, "xlsx")).toBe(false));
});
const file = {
  id: "sheet",
  name: "Artikel.xlsx",
  rev: 1,
  ext: "xlsx",
  actions: ["edit", "use"],
  currentRev: 3,
};
const answer = {
  id: "msg",
  chat: "chat",
  owner: "me",
  role: "assistant",
  state: "done",
  meta: { outputs: [file] },
  text: "",
  created: 123,
  seq: 1,
  model: "test",
};
const target = (
  path: Msg[],
  opened?: Parameters<typeof editTarget>[3],
  text = "Ändere B2",
) => editTarget(text, path, "me", opened, (m) => m.meta.outputs ?? []);
it("continues only an unambiguous workbook on the active path", () => {
  expect(target([answer])).toMatchObject({ id: "sheet", rev: 3 });
  expect(target([])).toBeUndefined();
  expect(target([{ ...answer, owner: "other" }])).toBeUndefined();
  expect(target([{ ...answer, state: "running" }])).toBeUndefined();
  expect(
    target([
      { ...answer, meta: { outputs: [file, { ...file, id: "other" }] } },
    ]),
  ).toBeUndefined();
  expect(
    target([
      {
        ...answer,
        meta: { outputs: [file, { ...file, id: "doc", ext: "docx" }] },
      },
    ]),
  ).toBeUndefined();
  expect(target([answer, { ...answer, meta: {} }])).toBeUndefined();
  expect(target([answer], { ...file, id: "unrelated" })).toBeUndefined();
  expect(target([answer], { ...file, source: true })).toBeUndefined();
  for (const actions of [["use"], ["edit"], []]) {
    const branch = [{ ...answer, meta: { outputs: [{ ...file, actions }] } }];
    expect(target(branch)).toBeUndefined();
    expect(target(branch, file)).toBeUndefined();
  }
});
it("resolves an accepted proposal and never crosses into a rejected one", () => {
  const meta = {
    context: [{ kind: "file", id: "sheet" }],
    proposalState: "accepted",
    acceptedRev: 2,
  };
  expect(target([answer, { ...answer, meta }])).toMatchObject({
    id: "sheet",
    rev: 3,
  });
  expect(
    target([
      answer,
      { ...answer, meta: { ...meta, proposalState: "rejected" } },
    ]),
  ).toBeUndefined();
  expect(
    target([answer, { ...answer, meta: {} }], { ...file, rev: 3 }),
  ).toMatchObject({ id: "sheet", rev: 3 });
});

it.each([
  ["docx", "Kürze die Einleitung bitte auf zwei Sätze"],
  ["docx", "Mach den Text etwas prägnanter."],
  ["docx", "Formuliere den zweiten Absatz um."],
  ["docx", "Kannst du die Überschrift noch ändern?"],
  ["pptx", "Ersetze auf Folie 3 den Titel"],
  ["pptx", "Mach die Stichpunkte kürzer"],
  ["pptx", "Make the first slide shorter"],
])("resumes a single generated %s when asked to %s", (ext, text) => {
  const out = { ...file, id: "result", name: "Vortrag." + ext, ext };
  const base = { ...answer, meta: { outputs: [out] } };
  const question = {
    ...answer,
    meta: { context: [{ kind: "file", id: "result", rev: 3 }] },
  };
  expect(target([base], undefined, text)).toMatchObject({
    id: "result",
    rev: 3,
  });
  expect(target([base, question], undefined, text)).toMatchObject({
    id: "result",
    rev: 3,
  });
  expect(
    target([base, { ...answer, meta: {} }], undefined, text),
  ).toBeUndefined();
  expect(
    target(
      [base, { ...question, meta: { ...question.meta, edit: true } }],
      undefined,
      text,
    ),
  ).toBeUndefined();
});
it.each([
  ["docx", "Kannst du das bitte nicht umformulieren?"],
  ["docx", "Wie kann ich meine Überschrift ändern?"],
  ["pptx", "Ändere die Excel-Tabelle"],
  ["docx", "Korrigiere A2"],
  ["pptx", "Bitte meine Antwort kürzen"],
  ["docx", "Erkläre die ersten beiden Absätze."],
  ["pptx", "Create a new presentation"],
  ["docx", "Kannst du die Präsentation kürzen?"],
  ["docx", "Erstelle eine neue Word Datei"],
  ["docx", "Übersetze „Guten Morgen“ ins Englische."],
  ["docx", "Formuliere mir ein Gedicht."],
  ["pptx", "Ändere meine Spracheinstellungen."],
  ["pptx", "Please translate the following."],
])("leaves %s untouched for %s", (ext, text) =>
  expect(wantsEdit(text, ext)).toBe(false),
);

it("keeps context only for a clear question about the current file", () => {
  const read = (text: string, opened?: typeof file) =>
    readTarget(text, [answer], "me", opened, (m) => m.meta.outputs);
  expect(read("Was steht in B2?")).toMatchObject({ id: "sheet", rev: 3 });
  expect(read("Summiere B2:B1201")).toMatchObject({ id: "sheet", rev: 3 });
  expect(read("Calculate the average of column B")).toMatchObject({
    id: "sheet",
    rev: 3,
  });
  expect(read("Addiere drei plus vier.")).toBeUndefined();
  expect(read("Wie hoch ist der Preis für Papier?", file)).toBeUndefined();
  expect(
    read("Wie hoch ist der Preis für Papier?", { ...file, rev: 3 }),
  ).toMatchObject({ id: "sheet" });
  for (const text of [
    "Was kostet eine neue Waschmaschine?",
    "Was ist dein Name?",
    "Wie wird das Wetter?",
    "Was steht auf Folie 3?",
    "Suche nach Preisen im Web",
  ]) {
    expect(read(text)).toBeUndefined();
  }
});
it("distinguishes different files in a single answer by explicit format", () => {
  const doc = { ...file, id: "doc", ext: "docx", name: "Bericht.docx" };
  const both = { ...answer, meta: { outputs: [file, doc] } };
  expect(target([both], undefined, "Kürze das Word-Dokument")).toMatchObject({
    id: "doc",
  });
  expect(target([both], undefined, "Ändere den Titel")).toBeUndefined();
  expect(target([both], undefined, "Ändere Word und Excel")).toBeUndefined();
});

it("only resumes the single eligible upload on the same turn", () => {
  const input = { ...file, rev: 1, editableRev: 2 };
  const user = { ...answer, id: "u", role: "user", meta: { files: [input] } };
  const reply = {
    ...answer,
    id: "a",
    meta: { context: [{ kind: "file", id: "sheet", rev: 1 }] },
  };
  const run = (a: object = {}, b: object = {}) =>
    target([
      { ...user, meta: { files: [{ ...input, ...a }] } },
      { ...reply, meta: { ...reply.meta, ...b } },
    ]);
  expect(run()).toMatchObject({ id: "sheet", rev: 2 });
  expect(
    run({}, { edit: true, proposalState: "accepted", acceptedRev: 2 }),
  ).toMatchObject({ rev: 2 });
  for (const item of [
    { anchor: "Plan!C3" },
    { projectSearch: true },
    { historical: true },
    { editableRev: undefined },
    { editableRev: 0 },
  ]) {
    expect(run(item)).toBeUndefined();
  }
  for (const opt of [
    { context: [] },
    { edit: true },
    { edit: true, proposalState: "obsolete" },
    { proposalState: "rejected" },
    { edit: true, proposalState: "accepted", acceptedRev: 3 },
  ])
    expect(run({}, opt)).toBeUndefined();
  expect(target([user, reply], { ...file, rev: 1 })).toBeUndefined();
  expect(
    target([user, reply], undefined, "Was steht in der Datei?"),
  ).toBeUndefined();
  expect(target([{ ...user, owner: "other" }, reply])).toBeUndefined();
  expect(
    target([{ ...user, meta: { files: [input, input] } }, reply]),
  ).toBeUndefined();
});
it("links a question about a price difference to an accepted workbook only", () => {
  const accepted = {
    ...answer,
    meta: {
      edit: true,
      proposalState: "accepted",
      acceptedRev: 2,
      context: [{ kind: "file", id: "sheet", rev: 1 }],
    },
  };
  const read = (text: string, messages: Msg[]) =>
    readTarget(text, messages, "me", undefined, (m) => m.meta.outputs ?? []);
  expect(
    read("Warum sind das 60 Euro mehr?", [answer, accepted]),
  ).toMatchObject({ id: "sheet", rev: 3 });
  expect(read("Warum sind das 60 Euro mehr?", [answer])).toBeUndefined();
  expect(read("Warum ist die Sonne rot?", [answer, accepted])).toBeUndefined();
});

it.each(["csv", "tsv"])(
  "keeps cell changes but excludes design requests for %s",
  (ext) => {
    const input = { ...file, name: "Daten." + ext, ext, editableRev: 1 };
    const path = [
      { ...answer, role: "user", meta: { files: [input] } },
      {
        ...answer,
        meta: { context: [{ kind: "file", id: input.id, rev: 1 }] },
      },
    ];
    const cursor = { anchor: "Daten!B2", editable: true };
    for (const text of [
      "Mach das schöner",
      "mach es in grün",
      "schöner bitte",
      "Mach die Formatierung schön",
    ]) {
      expect(target(path, undefined, text)).toBeUndefined();
      expect(spokenTarget(text, input, cursor)).toBeUndefined();
    }
    const change = "Setze B2 auf 18";
    expect(target(path, undefined, change)).toMatchObject({
      id: input.id,
      ext,
    });
    expect(spokenTarget(change, input, cursor)).toMatchObject({
      id: input.id,
      ext,
      anchor: cursor.anchor,
    });
  },
);

describe.each(["xlsx", "docx", "pptx"])("casual %s follow-ups", (ext) => {
  const out = { ...file, ext, name: "Entwurf." + ext };
  const base = { ...answer, meta: { outputs: [out] } };
  const active = { ...out, rev: 3 };
  it.each([
    "mach die Formatierung schön",
    "verbesser noch dies das und jenes",
    "mach das schöner",
    "noch etwas moderner",
    "mach es in grün",
    "verbessere Layout und Texte",
    "noch professioneller",
    "Mach es schöner ohne die Daten zu ändern",
    "Schöner bitte!",
    "nochmal verbessern",
    "Kannst du die Datei bitte in Blau gestalten?",
    "Mach es in Rot",
    "Mach es in Orange",
    "Mach es in Petrol",
    "Mach es in Violett",
    "Mach es in Schiefergrau",
    "Mach es mal etwas übersichtlicher und professioneller.",
    "Formatiere das bitte einheitlich",
    "Könntest du das Layout noch verbessern?",
    "mach das schön und modern",
    "bitte noch ein bisschen hübscher",
    "Make it more professional",
  ])("recognises the same request open or closed: %s", (text) => {
    for (const opened of [undefined, active]) {
      expect(target([base], opened, text)).toMatchObject({
        id: out.id,
        rev: 3,
      });
    }
  });
  it.each([
    "Wie mache ich die Formatierung schön?",
    "Kannst du mir zeigen, wie ich die Überschriften blau mache?",
    "Wie könnte man das Layout noch verbessern?",
    "Ist das noch professioneller?",
    "Was wäre etwas moderner?",
    "Wäre das schöner in grün?",
    "Soll ich es in Grün machen?",
    "Welche Farben würden das verbessern?",
    "Nur im Chat antworten: mach die Formatierung schön",
    "Bitte das Layout nicht verbessern.",
    "Mach das bitte nicht schöner",
    "Bitte nicht nochmal verbessern",
    "Mach es schöner ohne die Datei zu ändern",
    "ohne die Daten zu ändern",
    "noch professioneller?",
    "mach die Überschriften blau",
    "Kannst du die Überschriften bitte dunkelblau machen?",
    "Mach die Kopfzeile fett",
    "Mach nur B2 fett",
    "Mach es in Gelb",
    "Mach es pink",
    "Mach das grün und blau",
    "Die Überschriften auf keinen Fall blau machen",
    "Mach deine Antwort noch professioneller",
    "Verbessere das Foto",
    "Verbessere das Layout meiner Webseite",
    "Mach das Logo grün",
    "Mach das in der anderen Datei schöner",
    "Mach das schön oder grün?",
    "Verbessere diesen Prompt",
    "Schreib mir eine Anleitung für ein professionelleres Layout",
    "Erstelle eine neue Präsentation",
    "Bitte als PDF exportieren",
    "Ändere die Farbe meines Profils",
    "„Mach es moderner“",
  ])("does not turn a question or other subject into an edit: %s", (text) => {
    expect(wantsEdit(text, ext)).toBe(false);
  });
  const prompt = {
    ...answer,
    role: "user",
    id: "q",
    parent: base.id,
    text: "mach die Formatierung schön",
    meta: { files: [], edit: false },
  };
  const plain = {
    ...answer,
    id: "a",
    parent: prompt.id,
    text: "Ich habe keinen Zugriff auf die Datei.",
    meta: { context: [{ kind: "preferences" }], edit: false, inherited: [] },
  };
  const retry = "mach das noch etwas moderner";
  it("can resume exactly one matching, unsuccessful plain chat turn", () => {
    for (const state of ["done", "failed"]) {
      for (const opened of [undefined, active]) {
        expect(
          target([base, prompt, { ...plain, state }], opened, retry),
        ).toMatchObject({ id: out.id, rev: 3 });
      }
    }
    for (const state of ["running", "restricted", "interrupted", "stopped"]) {
      expect(
        target([base, prompt, { ...plain, state }], undefined, retry),
      ).toBeUndefined();
    }
    expect(
      target([base, prompt, plain], undefined, "Wie sieht das aus?"),
    ).toBeUndefined();
    expect(
      target([base, prompt, plain, prompt, plain], undefined, retry),
    ).toBeUndefined();
    expect(
      target([base, prompt, plain], { ...active, rev: 1 }, retry),
    ).toBeUndefined();
    expect(
      target([base, prompt, plain], { ...active, source: true }, retry),
    ).toBeUndefined();
    expect(
      target([base, prompt, plain], { ...active, id: "other" }, retry),
    ).toBeUndefined();
    for (const change of [
      { text: "Wie ist das Wetter?" },
      { parent: "other" },
      { owner: "other" },
      { meta: { omitFromContext: 1 } },
      { meta: { files: [out] } },
      { meta: { edit: true } },
    ])
      expect(
        target([base, { ...prompt, ...change }, plain], undefined, retry),
      ).toBeUndefined();
    for (const meta of [
      { edit: true },
      { proposalState: "rejected" },
      { proposalState: "obsolete" },
      { generate: ext },
      { comparison: "pair" },
      { sources: [{}] },
      { context: [{ kind: "collection" }] },
      { inherited: [{ kind: "file", id: "other" }] },
    ])
      expect(
        target([base, prompt, { ...plain, meta }], undefined, retry),
      ).toBeUndefined();
    expect(
      target(
        [base, { ...plain, meta: { proposalState: "rejected" } }],
        active,
        retry,
      ),
    ).toBeUndefined();
  });
});

it.each([
  [
    "xlsx",
    "Mach die Formatierung schön und erhöhe die Menge für Papier auf 18",
  ],
  ["xlsx", "Füge zwei Kunden hinzu und mach es in grün"],
  ["docx", "Mach das Layout moderner und kürze die Einleitung"],
  ["pptx", "Mach das Layout moderner und kürze die Einleitung"],
])("combines a %s content change and a visual request: %s", (ext, text) => {
  const out = { ...file, ext, name: "Entwurf." + ext };
  expect(
    target([{ ...answer, meta: { outputs: [out] } }], undefined, text),
  ).toMatchObject({ id: out.id, rev: 3 });
});

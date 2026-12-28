import { expect, it } from "vitest";
import { voiceCommand, visibleFile } from "./voiceCommands";

it("opens only explicitly requested files and drafts, never executes approval", () => {
  expect(voiceCommand("Öffne bitte die Datei Kosten.")).toEqual({
    kind: "open",
    name: "Kosten",
  });
  expect(voiceCommand("Open my file Budget.xlsx")).toEqual({
    kind: "open",
    name: "Budget.xlsx",
  });
  expect(voiceCommand("Öffne einen Entwurf mit dem Titel Checkliste")).toEqual({
    kind: "draft",
    title: "Checkliste",
  });
  expect(voiceCommand("Create a new draft named Notes")).toEqual({
    kind: "draft",
    title: "Notes",
  });
  for (const s of [
    "Ja",
    "Send it",
    "Lösche den Entwurf",
    "Erkläre: Öffne die Datei Anhang.",
    "Datei A freigeben",
  ]) {
    expect(voiceCommand(s)).toBeUndefined();
  }
});

it("requires one visible file and one revision, regardless of tab order", () => {
  const x = { name: "Kosten.xlsx", rev: 2, id: "x" };
  expect(visibleFile("kosten", [x], [x])).toEqual(x);
  expect(visibleFile("Kosten Punkt xlsx", [], [x])).toEqual(x);
  for (const other of [
    { ...x, rev: 1 },
    { ...x, id: "y" },
    { ...x, id: "y", name: "Kosten.docx" },
  ])
    expect(visibleFile("Kosten", [x], [other])).toBeUndefined();
  expect(visibleFile("Kos", [x], [])).toBeUndefined();
  expect(
    visibleFile("Kosten", [], [{ ...x, proposal: "draft" }]),
  ).toBeUndefined();
});

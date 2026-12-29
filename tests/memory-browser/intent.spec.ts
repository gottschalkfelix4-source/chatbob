import { test, expect } from "@playwright/test";
import { login } from "../ui/support";
import { isMemoryRequest } from "../../web/memoryIntent";

test("T17 · Änderungen am aktiven Dokument bleiben beim Dokument", () => {
  for (const q of [
    "ändere das Zahlenformat",
    "Ändere die Sprache der Tabelle",
    "ändere die Währung in Spalte A",
    "Ändere das",
    "Vergiss nicht das Diagramm",
  ])
    expect(isMemoryRequest(q, true)).toBeFalsy();
  for (const q of [
    "Ändere meine Währung auf CHF",
    "Ändere die bevorzugte Sprache",
    "Korrigiere meine Erinnerung",
    "Merke dir bitte die Währung",
  ])
    expect(isMemoryRequest(q, true)).toBeTruthy();
  expect(isMemoryRequest("Ändere das")).toBeTruthy();
});
test("T17 · Ausdrücklicher Wunsch, Korrektur und Vergessen ohne Modell", async ({
  page,
}) => {
  await login(page, "Mira");
  const outbound: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(plan|send)$/.test(r.url())) outbound.push(r.url());
  });
  const input = page.getByLabel("Nachricht", { exact: true });
  const dialog = page.getByRole("dialog");
  async function enter(q: string) {
    await input.fill(q);
    await input.press("Enter");
  }
  for (const [q, value] of [
    ["Merk dir, dass ich Beträge in Euro sehen möchte", "Beträge in Euro"],
    [
      "Bitte ändere meine Währung von Euro auf CHF",
      "Beträge in Schweizer Franken",
    ],
  ]) {
    await enter(q);
    await expect(dialog.getByRole("textbox", { name: "Inhalt" })).toHaveValue(
      value,
    );
    await dialog
      .getByRole("button", { name: "Speichern", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  }
  await enter("Vergiss meine bevorzugte Währung");
  await expect(dialog).toContainText("Beträge in Schweizer Franken");
  await dialog.getByRole("button", { name: "Jetzt vergessen" }).click();
  await expect(dialog).toHaveCount(0);
  expect(outbound).toEqual([]);
});

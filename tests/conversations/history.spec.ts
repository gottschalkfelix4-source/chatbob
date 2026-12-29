import { test, expect } from "@playwright/test";
import { button, isolate, audit } from "../accessibility/support";
import { login } from "../ui/support";

test("513 Chats mit altem Pin und 311 Projekten laden vollständig und ohne doppelte Einträge", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p, "Nina");
  const chats = p.locator(".histItem > button[title^='Dialog ']");
  await expect(chats).toHaveCount(60);
  await expect(chats.first()).toHaveText("Dialog 1");
  for (let i = 2; i <= 9; i++) {
    await button(p, "Mehr laden").click();
    await expect(chats).toHaveCount(Math.min(513, 60 * i));
  }
  expect(new Set(await chats.allTextContents()).size).toBe(513);
  await expect(button(p, "Mehr laden")).toHaveCount(0);
  await button(p, "Projekte").click();
  await expect(
    p
      .locator(".dataList .entry strong")
      .filter({ hasText: /^Projekt 1$/ })
      .first(),
  ).toBeVisible();
  await expect(p.locator(".dataList .entry")).toHaveCount(311);
});

test("Auswahl, gemeinsame Folgenanzeige, eigener Abschnitt, Archiv und Rückkehr", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p, "Nina");
  const choose = async () => {
    await button(p, "Chats auswählen").click();
    for (const name of ["Dialog 511", "Dialog 512"])
      await p.getByRole("checkbox", { name, exact: true }).check();
    await button(p, "Organisieren (2)").click();
  };
  await choose();
  await p
    .getByRole("combobox", { name: "Aktion", exact: true })
    .selectOption("section");
  await p.getByLabel("Neuer Abschnitt").fill("Quartalsprüfung");
  await expect(p.locator(".historyPreview")).toContainText("Quartalsprüfung");
  await expect(p.getByText("2 von 2 Chats ändern sich")).toBeVisible();
  await audit(p, "Abschnittsvorschau");
  await button(p, "Änderung übernehmen").click();
  await expect(
    p.locator(".sectionLabel").filter({ hasText: "Quartalsprüfung" }),
  ).toHaveCount(1);
  await choose();
  await p
    .getByRole("combobox", { name: "Aktion", exact: true })
    .selectOption("archive");
  await button(p, "Änderung übernehmen").click();
  await expect(button(p, "Dialog 511")).toHaveCount(0);
  await button(p, "Archiv anzeigen").click();
  await expect(button(p, "Dialog 511")).toBeVisible();
  await choose();
  await button(p, "Änderung übernehmen").click();
  await expect(button(p, "Dialog 511")).toHaveCount(0);
  await button(p, "Zum Verlauf").click();
  await expect(button(p, "Dialog 512")).toBeVisible();
});

test("Rechtsklick und Ziehen ins Projekt öffnen vor jeder Änderung die bestehende Prüfung", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p, "Nina");
  const entry = button(p, "Dialog 513");
  await entry.click({ button: "right" });
  await expect(p.getByRole("menuitem", { name: "Verschieben" })).toBeVisible();
  await p.keyboard.press("Escape");
  const changes: string[] = [];
  p.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/api/items/"))
      changes.push(r.url());
  });
  await entry.dragTo(button(p, "Projekt 311"));
  const dialog = p.getByRole("dialog");
  await expect(dialog).toContainText("Verschieben");
  await expect(dialog.locator("select option:checked")).toContainText(
    "Projekt 311",
  );
  await expect(
    dialog.getByRole("button", { name: "Verschieben", exact: true }),
  ).toBeDisabled();
  await p.keyboard.press("Escape");
  expect(changes).toHaveLength(0);
});

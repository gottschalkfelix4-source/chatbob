import { test, expect } from "@playwright/test";
import { login, shot } from "./support";
test("Chat, branch, selection and live proposal", async ({ page: p }) => {
  const errors: string[] = [];
  p.on("pageerror", (err) => errors.push(err.message));
  p.on("response", (resp) => {
    if (resp.status() >= 400) console.log(resp.status(), resp.url());
  });
  await login(p);
  await shot(p, "chat");
  await p.locator(".modelChoose").click();
  await expect(p.getByRole("dialog")).toBeVisible();
  await shot(p, "models");
  await p.keyboard.press("Escape");
  await p
    .getByRole("button", { name: "Dokument erstellen", exact: true })
    .click();
  await p.getByRole("dialog").locator("select").selectOption("xlsx");
  await p.getByText("Beispiel „Kosten.xlsx“", { exact: false }).click();
  await p.getByRole("button", { name: "Erstellen und öffnen" }).click();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  await p
    .getByLabel("Nachricht", { exact: true })
    .fill("Welche Kosten sind geplant?");
  await p.getByLabel("Nachricht", { exact: true }).press("Enter");
  await expect(p.locator(".reply .prose table")).toBeVisible();
  await expect(p.locator(".reply .prose")).toContainText("Gesamtkosten");
  await shot(p, "conversation");
  await p.locator('[data-cell="C3"]').click();
  await p.getByRole("button", { name: "Mit KI bearbeiten" }).click();
  await expect(p.locator(".chiprow")).toContainText("Planung!C3");
  await p
    .getByLabel("Nachricht", { exact: true })
    .fill(
      "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
    );
  await p.getByLabel("Nachricht", { exact: true }).press("Enter");
  await p.getByRole("button", { name: "Änderungen prüfen" }).click();
  await expect(p.locator(".diff")).toHaveCount(4);
  await shot(p, "office");
  await p.getByRole("button", { name: "Annehmen", exact: true }).click();
  await p.getByRole("button", { name: "Version speichern" }).click();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.360");
  await p.locator('[data-cell="B3"]').dblclick();
  await p.getByLabel("Zellwert").fill("5");
  await p.getByLabel("Zellwert").press("Enter");
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.525");
  await p.getByRole("button", { name: "Speichern", exact: true }).click();
  await p.getByRole("button", { name: "Version speichern" }).click();
  await expect(p.locator(".docHead")).toContainText("v3");
  await p.reload();
  await expect(p.locator(".history")).toContainText("Welche Kosten");
  expect(errors).toEqual([]);
});

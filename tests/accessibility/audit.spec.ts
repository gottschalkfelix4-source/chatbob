import { test, expect } from "@playwright/test";
import { login } from "../ui/support";
import { isolate, audit, button, composer } from "./support";

test("T26 · Axe · Anmeldung, Chat, Suche, Antwort, Navigation und Hauptseiten", async ({
  page: p,
}) => {
  await isolate(p);
  await p.goto("./");
  await expect(button(p, "Anmelden")).toBeVisible();
  await audit(p, "Anmelden");
  await login(p);
  await audit(p, "Neuer Chat");
  await p.keyboard.press("Control+k");
  await expect(p.getByRole("dialog")).toBeVisible();
  await audit(p, "Suche");
  await p.keyboard.press("Escape");
  await composer(p).fill("2+3");
  await composer(p).press("Enter");
  await expect(p.locator(".reply .prose")).toContainText("5");
  await audit(p, "Antwort");
  for (const [name, text] of [
    ["Bibliothek", "Bericht.docx"],
    ["Projekte", "Büroumzug"],
    ["Aufgaben", "Serverkosten prüfen"],
    ["Entdecken", "Assistenten"],
    ["Verwaltung", "Redaktion"],
  ]) {
    await p
      .locator(".sidebar")
      .getByRole("button", { name, exact: true })
      .click();
    await expect(p.locator(".pagebar h1")).toBeVisible();
    await expect(
      p.locator(".pageBody").getByText(text, { exact: true }).first(),
    ).toBeVisible();
    await expect(p.locator(".pageBody .busy")).toHaveCount(0);
    await audit(p, name);
    await button(p, "Chat").first().click();
  }
  await p.setViewportSize({ width: 320, height: 480 });
  await audit(p, "Mobil");
  await button(p, "Navigation öffnen").click();
  await expect(p.locator(".sidebar")).toBeVisible();
  await audit(p, "Navigation");
  await p.screenshot({ path: test.info().outputPath("drawer.png") });
});

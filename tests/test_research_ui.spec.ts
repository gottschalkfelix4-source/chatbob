import { test, expect, type Page } from "@playwright/test";
import { login } from "./research_ui_support";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function verifyLayout(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await p
      .locator('[role="dialog"]')
      .evaluateAll((els) =>
        els.every((el) => el.clientWidth >= el.scrollWidth - 1),
      ),
  ).toBe(true);
}

for (const width of [1440, 360]) {
  test(
    "Editable search, linked sources and report " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      await button(p, "Recherchieren").click();
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill("Wie hoch ist der Anteil?");
      await input.press("Enter");
      const dialog = p.getByRole("dialog");
      await expect(dialog).toContainText("Rechercheplan");
      await p.getByLabel("Originalseiten aufrufen").uncheck();
      await p.getByLabel("Suchfrage 1").fill("Erste Messung");
      await p.getByLabel("Suchfrage 2").fill("Zweite Studie");
      await p.getByLabel("Suchfrage 3").fill("Dritt Archiv");
      p.once("dialog", (d) => d.accept());
      await button(p, "Erste Frage testen").click();
      await expect(dialog).toContainText("1 Treffer");
      await verifyLayout(p);
      await p.screenshot({ path: ".local/research-ui/plan-" + width + ".png" });
      await button(p, "Versand prüfen").click();
      await expect(p.locator('.transfer')).toContainText("Erste Messung");
      await p.locator('.transfer').getByRole("button", { name: "Senden", exact: true }).click();
      await expect(p.locator(".reply .prose")).toContainText(
        "Die Ergebnisse weichen ab",
      );
      await expect(p.locator(".researchRef")).toHaveCount(2);
      await p.locator(".researchRef").nth(1).click();
      await expect(dialog.locator(".researchCitation.selected")).toContainText(
        "58 Prozent",
      );
      await expect(dialog.locator(".researchCitation")).toHaveCount(3);
      await expect(dialog).toContainText("Mögliche Widersprüche");
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/sources-" + width + ".png",
      });
      for (const ext of ["PDF", "DOCX"]) {
        const download = p.waitForEvent("download");
        await button(p, ext).click();
        expect((await download).suggestedFilename()).toBe(
          "Chatbob-Recherche." + ext.toLowerCase(),
        );
      }
      expect(errors).toEqual([]);
    },
  );
  test(
    "Tool preview, reject, read rule and connector " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      if (width === 360)
        await p.getByRole("button", { name: /^Navigation( öffnen)?$/ }).click();
      await button(p, "Entdecken").click();
      await button(p, "Werkzeuge").click();
      const dialog = p.getByRole("dialog");
      await expect(p.locator(".toolList")).toContainText("Archivsuche");
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/tools-" + width + ".png",
      });
      p.once("dialog", (d) => d.accept());
      await button(p, "Verbindung prüfen").click();
      await expect(
        p.getByText("Ziel erreichbar.", { exact: false }),
      ).toBeVisible();
      await button(p, "Aufrufen").click();
      await dialog
        .locator("textarea")
        .fill(JSON.stringify({ query: "Planung " + width }));
      await button(p, "Vorschau erstellen").click();
      await expect(dialog).toContainText("Diesen Aufruf prüfen");
      await button(p, "Ablehnen").click();
      await button(p, "Vorschau erstellen").click();
      await p.getByLabel(/Diesen identischen Lesezugriff/).check();
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/approval-" + width + ".png",
      });
      await button(p, "Zulassen und ausführen").click();
      await expect(dialog).toContainText("Treffer aus dem Testarchiv");
      await p.keyboard.press("Escape");
      await button(p, "Verlauf").click();
      await expect(p.locator(".dataList.toolList")).toContainText(
        "Erfolgreich",
      );
      await p.locator(".toolList details summary").first().click();
      await button(p, "Leseregel widerrufen").first().click();
      await button(p, "Konnektoren").click();
      await button(p, "Verbinden").click();
      await dialog
        .locator("input[type=password]")
        .fill("SyntheticPersonalFixture");
      await dialog
        .getByRole("button", { name: "Verbinden", exact: true })
        .click();
      await button(p, "Aufrufen").click();
      await dialog.locator("textarea").fill(JSON.stringify({ query: "Daten" }));
      await button(p, "Vorschau erstellen").click();
      await button(p, "Nur diesmal ausführen").click();
      await expect(dialog).toContainText("Treffer aus dem Testarchiv");
      await p.keyboard.press("Escape");
      await button(p, "Verbunden").click();
      p.once("dialog", (d) => d.accept());
      await button(p, "Trennen").click();
      await expect(button(p, "Verbinden")).toBeVisible();
      expect(errors).toEqual([]);
    },
  );
}

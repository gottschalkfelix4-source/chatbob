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
    "Interactive spreadsheet calculations and native outputs " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("response", (resp) => {
        if (resp.status() >= 400) console.log(resp.status(), resp.url());
      });
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      await button(p, "Anhänge und Werkzeuge").click();
      await button(p, "Tabellen analysieren").click();
      const dialog = p.getByRole("dialog");
      await expect(dialog).toContainText("Tabellenanalyse");
      const chooser = p.waitForEvent("filechooser");
      await button(p, "Tabelle hochladen").click();
      await (
        await chooser
      ).setFiles({
        name: "Ausgaben-" + width + ".csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Bereich;Menge;Preis\nServer;2;1200\nSpeicher;4;150\nNetzwerk;1;300\nSumme;;3300\n",
        ),
      });
      await expect(dialog).toContainText("CSV und TSV importieren");
      await expect(
        dialog.getByRole("region", { name: "Importvorschau" }),
      ).toContainText("Speicher");
      await verifyLayout(p);
      await button(p, "Importieren").click();
      await expect(
        dialog.locator("select").first().locator("option:checked"),
      ).toContainText("Ausgaben-" + width);
      await expect(dialog).toContainText("3 Spalten untersuchen");
      await dialog.getByText("3 Spalten untersuchen", { exact: false }).click();
      await expect(dialog).toContainText("Verschieden");
      await verifyLayout(p);
      await dialog.getByText("3 Spalten untersuchen", { exact: false }).click();
      await dialog.getByLabel("Spalte berechnen").check();
      await dialog.getByLabel("Spaltenname").fill("Postenkosten");
      await button(p, "Auswerten").click();
      await expect(dialog.locator(".analysisHeadline")).toContainText("3.300");
      await expect(dialog.locator(".analysisPlot tbody tr")).toHaveCount(3);
      await dialog.locator(".analysisPlot tbody button").nth(1).click();
      await expect(dialog.locator(".analysisPoint")).toContainText("600");
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/analysis-" + width + ".png",
      });
      await dialog
        .getByRole("combobox", { name: "Diagramm", exact: true })
        .selectOption("line");
      await expect(dialog.locator(".analysisHeadline")).toHaveCount(0);
      await button(p, "Filter hinzufügen").click();
      await dialog
        .getByRole("combobox", { name: "Bedingung", exact: true })
        .selectOption("gt");
      await dialog.getByLabel("Wert", { exact: true }).fill("300");
      await button(p, "Auswerten").click();
      await expect(dialog.locator(".analysisHeadline")).toContainText("3.000");
      await dialog
        .getByText("Berechnungsweg und Ausschlüsse", { exact: true })
        .click();
      await expect(dialog).toContainText("Summenzeilen");
      await verifyLayout(p);
      await button(p, "Tabelle speichern").click();
      await expect(dialog).toHaveCount(0);
      await expect(p.locator('[data-cell="B2"]')).toContainText("2.400");
      await button(p, "Tabellen analysieren").click();
      await expect(dialog).toContainText("Auswertung Ausgaben-" + width);
      await button(p, "Auswerten").click();
      await expect(dialog.locator(".analysisHeadline")).toBeVisible();
      await button(p, "Bericht speichern").click();
      await expect(dialog).toHaveCount(0);
      await expect(
        p.locator(".docHead").filter({ hasText: ".docx" }),
      ).toHaveCount(1);
      expect(errors).toEqual([]);
    },
  );
}

import { expect, test } from "@playwright/test";
import { login } from "../ui/support";

for (const [format, ext, selector] of [
  ["Word", "docx", ".wordPage"],
  ["Excel", "xlsx", '[data-cell="A1"]'],
  ["PowerPoint", "pptx", ".slideCanvas"],
]) {
  test(
    format + " manuell erstellen, Vorschau, Druck und Rückkehr",
    async ({ page }) => {
      await login(page);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await button("Bibliothek").click();
      await button("Neu").click();
      const dialog = page.getByRole("dialog");
      await button(format).click();
      await dialog.getByLabel("Dateiname").fill("Beispiel.v2." + ext);
      const body =
        ext === "xlsx" ? "Artikel\tMenge\nPapier\t3" : "Text aus der Prüfdatei";
      await dialog.locator("textarea").fill(body);
      let posts = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/files/new", async (r) => {
        posts++;
        expect(r.request().postDataJSON().text).toBe(body);
        await gate;
        await r.continue();
      });
      await button("Erstellen und öffnen").click();
      await expect(dialog.getByRole("status")).toContainText("wird erstellt");
      release();
      await expect(page.locator(".docHead")).toContainText(
        "Beispiel.v2." + ext,
      );
      expect(posts).toBe(1);
      await expect(page.locator(selector).first()).toBeVisible();
      if (ext === "xlsx") {
        await expect(page.locator(".workGrid")).toContainText("Papier");
        await expect(page.locator(".workGrid")).toContainText("Menge");
      }
      if (ext === "docx") {
        await page.route(
          "**/api/files/*/preview?*",
          (r) => r.fulfill({ status: 503, json: { detail: "Brücke fehlt" } }),
          { times: 1 },
        );
      }
      await button("Druckansicht").click();
      if (ext === "docx") {
        await expect(page.locator(".officePreviewError")).toContainText(
          "LibreOffice",
        );
        await button("Erneut versuchen").click();
      }
      await expect(page.locator(".pdfScroll .officeStatus")).toContainText(
        "LibreOffice",
      );
      await expect(page.locator(".pdfPage img")).toBeVisible({
        timeout: 66000,
      });
      expect(
        await page
          .locator(".pdfPage img")
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      ).toBeGreaterThan(300);
      await button("Bearbeiten").click();
      await expect(page.locator(selector).first()).toBeVisible();
      if (ext === "docx") {
        await page
          .locator(".wordPage")
          .getByText("Text aus der Prüfdatei")
          .click();
        const field = page.locator(".wordPage textarea");
        await field.fill("Bearbeitete Fassung");
        await field.blur();
        await button("Speichern").click();
        await button("Version speichern").click();
        await expect(page.locator(".docHead small")).toContainText("v2");
        await expect(page.locator(".wordPage textarea")).toHaveValue(
          "Bearbeitete Fassung",
        );
      }
    },
  );
}

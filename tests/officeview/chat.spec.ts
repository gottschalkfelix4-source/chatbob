import { expect, test, type Page } from "@playwright/test";
import { login } from "../ui/support";

async function ask(page: Page, text: string) {
  await login(page);
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(text);
  await input.press("Enter");
}

for (const extension of ["xlsx", "pptx", "docx", "pdf"]) {
  test(
    "Chat erzeugt Datei mit Vorschau und Download " + extension,
    async ({ page }) => {
      if (extension === "xlsx")
        await page.setViewportSize({ width: 375, height: 812 });
      await ask(page, "Erstelle eine Datei als " + extension);
      await expect(page.locator('[data-phase="compose"]')).toBeVisible();
      const card = page.locator(".generatedFile");
      await expect(card).toBeVisible();
      await expect
        .poll(
          () =>
            card
              .locator("img")
              .evaluate((image: HTMLImageElement) => image.naturalWidth),
          { timeout: 25000 },
        )
        .toBeGreaterThan(50);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: ".local/office-browser/chat-" + extension + ".png",
      });
      const downloading = page.waitForEvent("download");
      await card.getByRole("button", { name: "Herunterladen" }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toMatch(
        new RegExp("\\." + extension + "$"),
      );
      expect(await download.failure()).toBeNull();
      await card.locator(".generatedOpen").click();
      await expect(page.locator(".docHead")).toContainText("." + extension);
    },
  );
}

test("Codephase endet mit der Antwort", async ({ page }) => {
  await ask(page, "Zeige Python");
  const status = page.locator('[data-phase="code"]');
  await expect(status).toBeVisible();
  await expect(status).toHaveCount(0);
  await expect(page.locator("pre").first()).toContainText("print(12)");
});

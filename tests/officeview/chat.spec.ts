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
      if (extension === "xlsx") {
        await expect(page.locator(".liveOffice")).toContainText("Einkauf");
        await expect(page.locator(".chatPane")).toBeHidden();
      } else {
        await expect(page.locator('[data-phase="compose"]')).toBeVisible();
      }
      const card = page.locator(".generatedFile");
      await expect(page.locator(".docHead")).toContainText("." + extension);
      if (extension === "xlsx") {
        await expect(page.locator(".workGrid")).toBeVisible();
        await page
          .locator(".switch")
          .getByRole("button", { name: "Chat" })
          .click();
        await card.locator(".fileLink").click();
        await expect(page.locator(".workGrid")).toBeVisible();
      }
      await page.getByRole("button", { name: "Datei schließen" }).click();
      await expect(page.locator(".docPane")).toHaveCount(0);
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

test("Kundenvorlage öffnet neben dem Chat und Folgefrage zeigt zehn prüfbare Zeilen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1720, height: 940 });
  await page.emulateMedia({ colorScheme: "dark" });
  await ask(page, "mach mal eine kleine excel mit kunden vorlage");
  const grid = page.locator(".workGrid");
  await expect(grid).toBeVisible();
  await expect(page.locator(".generatedFile.beside")).toBeVisible();
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(
    page.getByRole("separator", { name: "Aufteilung" }),
  ).toBeVisible();
  await expect(grid.locator('[data-cell="B3"]')).toContainText("Firma");
  const title = grid.locator('[data-cell="A1"]');
  await expect(title).toHaveAttribute("aria-selected", "true");
  await expect(title).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await grid.locator('[data-cell="B4"]').click();
  await expect(page.getByLabel("Zelladresse")).toHaveValue("B4");
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill("füll die mal mit 10 beispielkunden aus");
  await expect(page.locator(".chiprow")).toContainText("Kundenliste.xlsx");
  await page.screenshot({ path: ".local/office-browser/workspace.png" });
  await input.press("Enter");
  await expect(grid.locator('[data-cell="B13"]')).toContainText("Beispiel 10", {
    timeout: 12000,
  });
  const accept = page.getByRole("button", { name: "Annehmen", exact: true });
  await expect(accept).toBeEnabled();
  await page.screenshot({ path: ".local/office-browser/modified.png" });
  await accept.click();
  await page.getByRole("button", { name: "Version speichern" }).click();
  await expect(page.locator(".docHead small")).toContainText("v2");
  await expect(grid.locator('[data-cell="B4"]')).toContainText("Beispiel 1");
  await page.getByRole("button", { name: "Datei schließen" }).click();
  await page.reload();
  await expect(page.locator(".generatedFile")).toBeVisible();
  await expect(page.locator(".docPane")).toHaveCount(0);
});

test("Codephase endet mit der Antwort", async ({ page }) => {
  await ask(page, "Zeige Python");
  const status = page.locator('[data-phase="code"]');
  await expect(status).toBeVisible();
  await expect(status).toHaveCount(0);
  await expect(page.locator("pre").first()).toContainText("print(12)");
});

test("Abgeschaltetes automatisches Öffnen lässt die Dateikarte bedienbar", async ({
  page,
}) => {
  await login(page);
  const setOpen = async (autoOpen: boolean) => {
    const r = await page.request.patch("./api/profile", {
      headers: { "X-Chatbob": "1" },
      data: { autoOpen },
    });
    expect(r.ok()).toBe(true);
  };
  await setOpen(false);
  try {
    await page.reload();
    await expect(page.getByText("Werkstatt", { exact: true }).first()).toBeVisible();
    const input = page.getByLabel("Nachricht", { exact: true });
    await input.fill("Erstelle mir eine PDF");
    await input.press("Enter");
    const open = page.locator(".generatedFile .generatedOpen");
    await expect(open).toBeVisible();
    await expect(page.locator(".docPane")).toHaveCount(0);
    await open.click();
    await expect(page.locator(".docHead")).toContainText(".pdf");
  } finally {
    await setOpen(true);
  }
});

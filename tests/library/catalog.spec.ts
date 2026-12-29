import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { login } from "../ui/support";

function button(p: Page, name: string) {
  return p.getByRole("button", { name, exact: true });
}
async function fit(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await p
      .locator(".pageBody")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
}
async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: width === 360 ? 800 : 768 });
  await login(page);
  if (width === 360) await button(page, "Navigation öffnen").click();
  await button(page, "Bibliothek").click();
  await expect(page.locator(".libraryEntries .entry")).toHaveCount(60);
  await fit(page);
}
test.beforeEach(async ({ page, baseURL }) => {
  await page
    .context()
    .route("**/*", (route) =>
      new URL(route.request().url()).origin === baseURL
        ? route.continue()
        : route.abort(),
    );
});
for (const width of [1366, 360]) {
  test(
    "Dateisuche, Unterordner und Filter über alle Seiten · " + width,
    async ({ page }) => {
      await open(page, width);
      await button(page, "Weitere Dateien").click();
      await expect(
        page.getByText("Archivplan.md", { exact: true }),
      ).toBeVisible();
      await button(page, "Vorherige Dateien").click();
      await expect(page.locator(".libraryEntries .entry")).toHaveCount(60);
      await page.getByLabel("Dateien und Tags durchsuchen").fill("BÜRO");
      await expect(
        page.getByText("Archivplan.md", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: /^Jahr/ }).click();
      await page.getByRole("button", { name: /^2026/ }).click();
      await expect(
        page.getByText("Archivplan.md", { exact: true }),
      ).toBeVisible();
      await fit(page);
      await page.screenshot({
        path: ".local/library-ui/tree-" + width + ".png",
      });
      const audit = await new AxeBuilder({ page })
        .include(".pageBody")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(audit.violations.map((v) => [v.id, v.nodes[0].target])).toEqual(
        [],
      );
      await button(page, "Alle Ordner").click();
      await page.getByLabel("Dateien und Tags durchsuchen").fill("");
      await page.getByLabel("Dateityp", { exact: true }).selectOption("md");
      await expect(page.locator(".libraryEntries .entry")).toHaveCount(1);
      await button(page, "Ansicht wechseln").click();
      await expect(page.locator(".libraryEntries.listGrid .entry")).toHaveCount(
        1,
      );
      await fit(page);
    },
  );
  test(
    "Duplikate gemeinsam ablegen, markieren, archivieren und zurückholen · " +
      width,
    async ({ page }) => {
      await open(page, width);
      const scope = page.getByLabel("Dateibereich", { exact: true });
      await scope.selectOption("duplicates");
      const search = page.getByLabel("Dateien und Tags durchsuchen");
      await search.fill(String(width));
      await expect(page.locator(".libraryEntries .entry")).toHaveCount(2);
      const boxes = page.locator(".libraryEntries").getByRole("checkbox");
      await boxes.first().check();
      await button(page, "Seite auswählen").click();
      await button(page, "Ablegen").click();
      await page.getByLabel("Zielordner").fill("Tests / Unterlagen " + width);
      await fit(page);
      await button(page, "Anwenden").click();
      await expect(button(page, "Alle Ordner")).toBeVisible();
      await expect(page.locator(".libraryEntries .entry")).toHaveCount(2);
      await boxes.first().check();
      await button(page, "Seite auswählen").click();
      await button(page, "Tag hinzufügen").click();
      await page.getByLabel("Neuer Tag").fill("Geprüft" + width);
      await button(page, "Anwenden").click();
      await expect(
        page.getByText("#Geprüft" + width, { exact: false }),
      ).toHaveCount(2);
      await boxes.first().check();
      await button(page, "Seite auswählen").click();
      await button(page, "Archivieren").click();
      await button(page, "Anwenden").click();
      await expect(
        page.getByText("Keine Dateien", { exact: true }),
      ).toBeVisible();
      await scope.selectOption("archive");
      await search.fill("Geprüft" + width);
      await expect(page.locator(".libraryEntries .entry")).toHaveCount(2);
      await boxes.first().check();
      await button(page, "Seite auswählen").click();
      await button(page, "Aus Archiv holen").click();
      await button(page, "Anwenden").click();
      await expect(
        page.getByText("Keine Dateien", { exact: true }),
      ).toBeVisible();
      await fit(page);
    },
  );
}
test("Öffnen aktualisiert die eigene Liste. Leeren erhält die Datei", async ({
  page,
}) => {
  await open(page, 1366);
  const opened = page.waitForResponse(
    (r) =>
      r.url().endsWith("/library/opened") && r.request().method() === "POST",
  );
  await page.getByText("Artikel-48.txt", { exact: true }).click();
  expect((await opened).ok()).toBe(true);
  await page.reload();
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
  await button(page, "Bibliothek").click();
  const scope = page.getByLabel("Dateibereich", { exact: true });
  await scope.selectOption("recent");
  await expect(page.getByText("Artikel-48.txt", { exact: true })).toBeVisible();
  await button(page, "Liste leeren").click();
  await expect(page.getByText("Keine Dateien", { exact: true })).toBeVisible();
  await scope.selectOption("active");
  await expect(page.getByText("Artikel-48.txt", { exact: true })).toBeVisible();
});

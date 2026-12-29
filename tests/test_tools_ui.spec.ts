import { test, expect, type Page } from "@playwright/test";
import { login } from "./research_ui_support";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });

async function navigate(p: Page, name: string, width: number) {
  if (width === 360)
    await p.getByRole("button", { name: /^Navigation( öffnen)?$/ }).click();
  await button(p, name).first().click();
}

async function openTools(p: Page, width: number) {
  await navigate(p, "Entdecken", width);
  await button(p, "Werkzeuge").click();
  await expect(p.locator(".toolList")).toContainText("Archivsuche");
}

async function layout(p: Page) {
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

async function read(p: Page, value: string, remember = false) {
  await button(p, "Aufrufen").click();
  const dialog = p.getByRole("dialog");
  await dialog.locator("textarea").fill(JSON.stringify({ query: value }));
  await button(p, "Vorschau erstellen").click();
  if (remember) await p.getByLabel(/Diesen identischen Lesezugriff/).check();
  await button(
    p,
    remember ? "Zulassen und ausführen" : "Nur diesmal ausführen",
  ).click();
  await expect(dialog).toContainText("Treffer aus dem Testarchiv");
  await p.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

test("T24 · eigenständige Leseregeln zeigen, unverändert prüfen und einzeln widerrufen", async ({
  page: p,
}) => {
  await login(p);
  await openTools(p, 1440);
  await read(p, "Orchidee", true);
  await read(p, "Veilchen", true);
  await button(p, "Zugänge").click();
  const items = p.locator(".toolAccess details");
  await expect(items).toHaveCount(2);
  const violet = items.filter({ hasText: "Veilchen" });
  await violet.locator("summary").click();
  await expect(violet).toContainText("Veilchen");
  await layout(p);
  await p.screenshot({ path: ".local/research-ui/rules.png" });
  await button(p, "Erneut prüfen").click();
  const area = p.getByRole("dialog").locator("textarea");
  await expect(area).toHaveValue(/Veilchen/);
  await expect(area).not.toBeEditable();
  await button(p, "Vorschau erstellen").click();
  await button(p, "Mit Leseregel ausführen").click();
  await expect(p.getByRole("dialog")).toContainText(
    "Treffer aus dem Testarchiv",
  );
  await p.keyboard.press("Escape");
  await violet
    .getByRole("button", { name: "Diese Leseregel widerrufen" })
    .click();
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Orchidee");
});

for (const width of [1440, 360]) {
  test(
    "T22 · persönlichen Treffer auswählen, Suchindex entfernen, Ergebnis und Zugang getrennt löschen " +
      width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      await openTools(p, width);
      await button(p, "Konnektoren").click();
      await button(p, "Verbinden").click();
      const dialog = p.getByRole("dialog");
      await dialog
        .locator("input[type=password]")
        .fill("ExampleAccess" + width);
      await dialog
        .getByRole("button", { name: "Verbinden", exact: true })
        .click();
      p.once("dialog", (d) => d.accept());
      await button(p, "Verbindung prüfen").click();
      await expect(p.locator(".toolDiagnostic")).toContainText(
        "OPTIONS erfolgreich",
      );
      const needle = "Alpenblick" + width;
      await read(p, needle);
      await button(p, "Verlauf").click();
      const latest = p.locator(".dataList.toolList details").first();
      await latest.locator("summary").click();
      await button(p, "Lokal durchsuchbar machen").first().click();
      await expect(latest).toContainText("Suchindex entfernen");
      await layout(p);
      await navigate(p, "Neuer Chat", width);
      await button(p, "Recherchieren").click();
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill("Wie groß ist der Anteil?");
      await input.press("Enter");
      await p.getByLabel("Originalseiten aufrufen").uncheck();
      await p.getByLabel(/Eigene Konnektorergebnisse durchsuchen/).fill(needle);
      const local = p.waitForResponse(
        (r) =>
          r.url().endsWith("/api/tool-sources") &&
          r.request().postDataJSON().query === needle,
      );
      await button(p, "Lokal suchen").click();
      expect((await local).ok()).toBe(true);
      await dialog
        .getByLabel(/Zusätzlicher Lesezugriff/)
        .selectOption({ index: 1 });
      await expect(dialog.locator(".connectorExcerpt")).toContainText(needle);
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/passages-" + width + ".png",
      });
      const info = p.waitForResponse((r) => r.url().endsWith("/api/plan"));
      await button(p, "Versand prüfen").click();
      const plan = await (await info).json();
      expect(JSON.stringify(plan)).not.toContain(needle);
      expect(plan.search.options.connector).toMatch(
        /^[a-f0-9]{32}\.[a-f0-9]{16}\.0$/,
      );
      await p
        .locator(".transfer")
        .getByRole("button", { name: "Abbrechen" })
        .click();
      await openTools(p, width);
      await button(p, "Verlauf").click();
      await latest.locator("summary").click();
      p.once("dialog", (d) => d.accept());
      await latest.getByRole("button", { name: "Suchindex entfernen" }).click();
      await expect(latest).toContainText("Lokal durchsuchbar machen");
      await latest.getByRole("button", { name: "Ergebnis anzeigen" }).click();
      await expect(latest).toContainText(needle);
      p.once("dialog", (d) => d.accept());
      await latest.getByRole("button", { name: "Ergebnis löschen" }).click();
      await expect(latest).toContainText("Ergebnis gelöscht");
      await expect(latest).not.toContainText(needle);
      await button(p, "Zugänge").click();
      await expect(p.locator(".toolAccess")).toContainText("Verbunden");
      p.once("dialog", (d) => d.accept());
      await button(p, "Trennen").first().click();
      await expect(p.locator(".toolAccess")).toContainText(
        "Keine persönlichen Zugänge.",
      );
      await layout(p);
      expect(errors).toEqual([]);
    },
  );
}

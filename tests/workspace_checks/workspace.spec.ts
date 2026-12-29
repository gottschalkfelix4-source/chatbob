import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { login } from "../ui/support";

function button(p: Page | Locator, name: string) {
  return p.getByRole("button", { name, exact: true });
}
async function openTool(p: Page, name: string) {
  await button(p, "Anhänge und Werkzeuge").click();
  await button(p, name).click();
  return p.getByRole("dialog");
}
async function layout(p: Page) {
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  expect(
    await p
      .locator('[role="dialog"],.readingRoom')
      .evaluateAll((nodes) =>
        nodes.every((el) => el.clientWidth >= el.scrollWidth - 1),
      ),
  ).toBe(true);
}
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.hostname === "127.0.0.1" || url.protocol === "blob:"
      ? route.continue()
      : route.abort();
  });
  await login(page);
});
for (const width of [1440, 360]) {
  test(
    "Chart point provenance, excluded row reasons and source jump " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height: 820 });
      const dialog = await openTool(p, "Tabellen analysieren");
      await dialog
        .getByRole("combobox", { name: "Quelldatei", exact: true })
        .selectOption({ label: "Prüfdaten.csv · v1" });
      await dialog
        .getByRole("combobox", { name: "Gruppieren nach" })
        .selectOption("A");
      await dialog
        .getByRole("combobox", { name: "Berechnung", exact: true })
        .selectOption("sum");
      await dialog
        .getByRole("combobox", { name: "Messwert", exact: true })
        .selectOption("B");
      await button(dialog, "Auswerten").click();
      await expect(dialog.locator(".analysisHeadline")).toContainText("1.985");
      const detail = dialog.locator(".analysisDrill");
      await dialog.locator(".analysisPlot tbody button").first().click();
      await expect(detail).toContainText("55 Zeilen im Diagrammpunkt");
      await expect(detail.locator("tbody tr")).toHaveCount(50);
      await button(detail, "Weiter").click();
      await expect(detail.locator("tbody tr")).toHaveCount(5);
      await expect(detail).toContainText("51–55 / 55");
      await layout(p);
      await dialog.getByRole("button", { name: /^Ausschlüsse prüfen/ }).click();
      await detail
        .getByRole("combobox", { name: "Ausschlussgrund" })
        .selectOption("invalid");
      await expect(detail.locator("tbody tr")).toHaveCount(1);
      await expect(detail).toContainText("fehlt");
      await layout(p);
      await detail.getByRole("button", { name: /Prüfdaten.csv.*!B59/ }).click();
      await expect(
        p.locator('[data-cell="B59"][aria-selected="true"]'),
      ).toContainText("fehlt");
      await expect(p.locator(".docHead")).toContainText("Quelle");
    },
  );
}

test("Checked run with pinned files, recheck after edits and HTML isolation", async ({
  page: p,
}) => {
  const external: string[] = [];
  p.on("request", (r) => {
    if (r.url().includes("external.invalid")) external.push(r.url());
  });
  const d = await openTool(p, "Code-Arbeitsbereich");
  const lang = d.locator("select").first();
  await lang.selectOption("py");
  const input = d.getByRole("textbox", { name: "Code", exact: true });
  await input.fill("# lokale Prüfung");
  await d
    .locator("summary")
    .filter({ hasText: "Textdateien zuordnen" })
    .click();
  await d.getByLabel("Notiz.txt · v1").check();
  const check = d.getByLabel("Code und Dateiauswahl für diesen Lauf geprüft");
  const run = button(d, "Isoliert ausführen");
  await expect(run).toBeDisabled();
  await check.check();
  await expect(run).toBeEnabled();
  await input.fill("# geändert");
  await expect(run).toBeDisabled();
  await expect(check).not.toBeChecked();
  await input.fill("# lokale Prüfung");
  await check.check();
  await run.click();
  await expect(d.locator("pre")).toContainText("Auswahl bestätigt");
  await expect(check).not.toBeChecked();
  await lang.selectOption("html");
  await input.fill(
    '<h2>Vorschau</h2><details><summary>Test</summary>Eintrag</details><script>alert(1)</script><img src="https://external.invalid/pixel"><a href="https://external.invalid/">Link</a>',
  );
  await button(d, "Vorschau").click();
  const frame = p.frameLocator('iframe[title="HTML-Vorschau"]');
  await frame.locator("summary").click();
  await expect(frame.locator("details[open]")).toBeVisible();
  expect(await frame.locator("script,img,a").count()).toEqual(0);
  expect(external).toEqual([]);
});

test("Declarative calculator edits, live results and creation as versioned JSON", async ({
  page: p,
}) => {
  const calls: string[] = [];
  p.on("request", (r) => {
    if (r.url().includes("/api/code/")) calls.push(r.url());
  });
  const d = await openTool(p, "Code-Arbeitsbereich");
  const input = d.getByRole("textbox", { name: "Code", exact: true });
  await input.fill("");
  await button(d, "Beispiel laden · Interaktiver Kostenrechner").click();
  const spec = await input.inputValue();
  const calc = d.getByRole("region", { name: "Interaktiver Rechner" });
  await expect(calc).toContainText("1.200 €");
  await calc.getByRole("spinbutton", { name: "Arbeitsplätze" }).fill("10");
  await expect(calc).toContainText("1.500 €");
  await input.fill(spec.replace('"op": "*"', '"op": "unbekannt"'));
  await expect(calc).toHaveCount(0);
  await input.fill(spec);
  await expect(calc).toContainText("1.200 €");
  await p.setViewportSize({ width: 360, height: 800 });
  await layout(p);
  await button(d, "Als Datei öffnen").click();
  await expect(d.getByLabel("Dateiname")).toHaveValue("Chatbob");
  await d.getByLabel("Dateiname").fill("Kostencheck");
  await button(d, "Erstellen und öffnen").click();
  await expect(p.locator(".docHead")).toContainText("Kostencheck.json");
  await button(p, "Code-Arbeitsbereich").click();
  await expect(d).toContainText("Ausgangsdatei · Kostencheck.json · v1");
  await button(d, "Schließen").click();
  await button(p, "Interaktiver Rechner").click();
  await expect(
    p.getByRole("region", { name: "Interaktiver Rechner" }),
  ).toContainText("1.200 €");
  await layout(p);
  expect(
    calls.filter((x) => x.endsWith("/run") || x.endsWith("/plan")),
  ).toEqual([]);
});

test("Local source comparison excludes private form drafts and notes", async ({
  page: p,
}) => {
  const sent: string[] = [];
  p.on("request", (r) => {
    if (
      r.postData()?.includes("Privatwort") ||
      r.url().includes("museum.example")
    )
      sent.push(r.url());
  });
  await button(p, "Entdecken").click();
  await button(p, "Browser").click();
  const main = p.locator(".readingRoom");
  if (
    await main
      .locator("summary")
      .filter({ hasText: "Erlaubte Ziele" })
      .isVisible()
  ) {
    const admin = main
      .locator("details")
      .filter({ hasText: "Erlaubte Ziele" })
      .first();
    if (!(await admin.locator("textarea").isVisible()))
      await admin.locator("summary").click();
    await admin.locator("textarea").fill("museum.example");
    await button(main, "Ziele speichern").click();
  }
  await button(main, "museum.example").click();
  await button(p, "Einmal abrufen").click();
  await button(main.locator("article"), "Absatz merken · 2").click();
  await main.getByLabel("Notizen zur Quelle").fill("Privatwort Notiz");
  await main.locator("summary").filter({ hasText: "Formularentwurf" }).click();
  await main.getByLabel("Meine Frage").fill("Privatwort Entwurf");
  await main.locator(".readerLink").filter({ hasText: "Im Archiv" }).click();
  await button(p, "Einmal abrufen").click();
  await button(main.locator("article"), "Absatz merken · 2").click();
  await main.locator(".readerStudy summary").click();
  const evidence = main.locator(".readerEvidence");
  await expect(evidence.locator("blockquote")).toHaveCount(2);
  await main.getByLabel("In gelesenen Seiten suchen").fill("Juli");
  await expect(evidence.locator("blockquote")).toHaveCount(1);
  await button(main, "Nur gemerkte Absätze").click();
  const next = p.waitForEvent("download");
  await button(main, "Belege speichern").click();
  const download = await next;
  expect(download.suggestedFilename()).toBe("Chatbob-Belege.txt");
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain("1921");
  expect(text).toContain("4. Juli");
  expect(text).not.toContain("Privatwort");
  await evidence.locator(".readerLink").first().click();
  await expect(main.locator("article [data-passage='0.1']")).toBeFocused();
  await main.locator("summary").filter({ hasText: "Formularentwurf" }).click();
  await expect(main.getByLabel("Meine Frage")).toHaveValue(
    "Privatwort Entwurf",
  );
  p.once("dialog", (d) => d.accept());
  await button(main, "Felder leeren").click();
  await expect(main.getByLabel("Meine Frage")).toHaveValue("");
  await p.setViewportSize({ width: 360, height: 800 });
  await layout(p);
  await button(main, "Übernehmen").click();
  await button(p, "Übernahme vorbereiten").click();
  await expect(main.getByRole("link")).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  const resumed = p.waitForResponse((r) => r.url().endsWith("/resume"));
  await button(main, "Lesen fortsetzen").click();
  expect((await resumed).ok()).toBe(true);
  await expect(main.getByRole("link")).toHaveCount(0);
  p.once("dialog", (d) => d.accept());
  await button(main, "Beenden").click();
  await expect(main.locator(".readerStudy")).toHaveCount(0);
  expect(sent).toEqual([]);
});

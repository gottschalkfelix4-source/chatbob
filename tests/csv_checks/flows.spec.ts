import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { login } from "../ui/support";

const root = ".local/csv-ui/";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const summary = (p: Page) => button(p, "Auswerten und exportieren");
async function setup(p: Page, width: number) {
  const errors: string[] = [],
    uploads: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.context().route("**/*", (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (
      url.origin !== "http://127.0.0.1:18183" ||
      /^\/api\/(send|plan|helpers)\b/.test(url.pathname)
    ) {
      errors.push(url.pathname);
      return route.abort();
    }
    if (url.pathname === "/api/files" && request.method() === "POST")
      uploads.push(request.url());
    return route.continue();
  });
  await p.setViewportSize({ width, height: width === 360 ? 800 : 850 });
  await login(p);
  expect(
    (
      await p.request.put("./api/drafts/home:new:base", {
        headers: { "X-Chatbob": "1" },
        data: {},
      })
    ).ok(),
  ).toBe(true);
  await p.reload();
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeEditable();
  return { errors, uploads };
}
async function shot(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: root + name + ".png", animations: "disabled" });
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await p
      .getByRole("dialog")
      .evaluateAll((els) =>
        els.every((el) => el.clientWidth >= el.scrollWidth - 1),
      ),
  ).toBe(true);
}
async function save(p: Page, format: string, filename: string) {
  const downloading = p.waitForEvent("download", { timeout: 8000 });
  await p
    .locator(".csvFormats")
    .getByRole("button", { name: format, exact: true })
    .click();
  const received = await downloading;
  expect(received.suggestedFilename()).toMatch(/-v1\.(csv|tsv|xlsx)$/);
  const path = root + filename + "." + format.toLowerCase();
  await received.saveAs(path);
  return readFileSync(path);
}
const data = (width: number) => [
  {
    name: "Bestellungen-" + width + ".csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      'Nummer;Region;Betrag;Aktiv;Datum;Anmerkung\r\n001;Nord;1.234,56;wahr;26.12.2026;"Müller; ""Süd""\nZeile 2"\r\n002;Nord;-1.000,00;falsch;2026-03-15;=2+2\r\n003;Süd;15,44;true;2026-12-01;Lieferung\r\n004;Nord;ungeprüft;false;;Termin\r\n',
      "latin1",
    ),
  },
  {
    name: "Umsatz-" + width + ".tsv",
    mimeType: "text/tab-separated-values",
    buffer: Buffer.from("Ost\t1.05\nWest\t2.10\nOst\t3.30\n"),
  },
];
async function tools(p: Page) {
  if (
    !(await summary(p).isVisible()) &&
    (await button(p, "Tabellenwerkzeuge").isVisible())
  )
    await button(p, "Tabellenwerkzeuge").click();
  await expect(summary(p)).toBeVisible();
}
test("Datentabelle bewahrt kleine Werte und vermeidet stillen Genauigkeitsverlust", async ({
  page: p,
}) => {
  const { errors } = await setup(p, 360);
  const name = "Messung.csv";
  await p.locator(".chat input[type=file][multiple]").setInputFiles({
    name,
    mimeType: "text/csv",
    buffer: Buffer.from("Ort;Wert\nA;999999999999999\nB;0,00000000000001\n"),
  });
  await button(p, "Importieren").click();
  await p.locator(".chiprow .fileTagOpen").filter({ hasText: name }).click();
  await expect(p.locator(".workGrid")).toBeVisible();
  await tools(p);
  await summary(p).click();
  await expect(p.locator(".csvTotal")).toContainText(
    "999.999.999.999.999,00000000000001",
  );
  await button(p, "Datentabelle").click();
  await expect(p.locator(".csvSummary table")).toContainText(
    "0,00000000000001",
  );
  await p.getByLabel("Gruppieren nach").selectOption("");
  await expect(p.locator(".csvTotal")).toContainText("2 von 2");
  await p.locator(".csvFormats").getByRole("button", { name: "XLSX" }).click();
  await expect(p.locator(".csvSummary .issue")).toContainText("Genauigkeit");
  const csv = (await save(p, "CSV", "precision-360")).toString("utf8");
  expect(csv).toContain("999999999999999,00000000000001");
  expect(errors).toEqual([]);
});
for (const width of [360, 1366]) {
  test(
    "Mehrfachimport mit Rückweg, Diagramm und gefilterten Daten " + width,
    async ({ page: p }) => {
      const { errors, uploads } = await setup(p, width);
      const input = p.locator(".chat input[type=file][multiple]"),
        [first, other] = data(width);
      await input.setInputFiles([first, other]);
      const preview = p.getByRole("region", { name: "Importvorschau" }),
        dialog = p.getByRole("dialog");
      await expect(preview).toContainText("Müller");
      await expect(dialog).toContainText("Windows-1252");
      await dialog.getByLabel("Zur Spalte").selectOption("3");
      const typed = dialog.getByLabel("Datentyp für Spalte C", { exact: true });
      await expect(typed).toBeFocused();
      await typed.selectOption("number");
      await expect(preview).toContainText("Typ prüfen · C5");
      await shot(p, "import-" + width);
      await button(p, "Nächste Datei").click();
      await expect(preview).toContainText("West");
      await dialog.getByLabel("Erste Zeile als Kopfzeile verwenden").uncheck();
      await dialog.getByLabel("Dezimalzeichen").selectOption(".");
      await expect(preview).toContainText("1.05");
      await button(p, "Zurück").click();
      await expect(typed).toHaveValue("number");
      await expect(preview).toContainText("Typ prüfen · C5");
      await button(p, "Nächste Datei").click();
      await expect(
        dialog.getByLabel("Erste Zeile als Kopfzeile verwenden"),
      ).not.toBeChecked();
      await expect(dialog.getByLabel("Dezimalzeichen")).toHaveValue(".");
      await expect(preview).toContainText("1.05");
      expect(uploads).toEqual([]);
      await button(p, "Importieren").click();
      await expect(p.locator(".chat .fileTagOpen")).toHaveCount(2);
      await expect(p.locator(".workGrid")).toHaveCount(0);
      await p
        .locator(".chat .fileTagOpen")
        .filter({ hasText: first.name })
        .click();
      await expect(p.locator(".workGrid")).toBeVisible();
      await tools(p);
      await summary(p).click();
      await expect(p.locator(".csvTotal")).toContainText("Summe 250");
      await expect(p.locator(".csvTotal")).toContainText("3 von 4");
      await expect(p.locator(".csvExclusions")).toContainText("C5");
      await expect(p.locator(".csvSummary .workPlot > svg rect")).toHaveCount(
        2,
      );
      await shot(p, "summary-" + width);
      await dialog.getByLabel("Kennzahl").selectOption("median");
      await expect(p.locator(".csvTotal")).toContainText("15,44");
      await dialog.getByLabel("Kennzahl").selectOption("sum");
      await expect(p.locator(".csvTotal")).toContainText("Summe 250");
      await dialog.getByLabel("Diagrammtyp").selectOption("line");
      await expect(p.locator(".csvSummary svg polyline")).toBeVisible();
      await button(p, "Datentabelle").click();
      await expect(p.locator(".csvSummary table")).toContainText("234,56");
      await button(p, "Datentabelle").click();
      await save(p, "XLSX", "summary-" + width);
      await p.keyboard.press("Escape");
      await expect(dialog.filter({ hasText: "Tabelle auswerten" })).toHaveCount(
        0,
      );
      await p.getByRole("button", { name: /^Spalte filtern B/ }).click();
      await p.getByLabel("Zeilen filtern").fill("Nord");
      await expect(p.locator(".workGrid .cells")).not.toContainText(
        "Lieferung",
      );
      await tools(p);
      await expect(button(p, "Zum Sortieren Filter löschen")).toBeDisabled();
      await summary(p).click();
      await expect(p.locator(".csvTotal")).toContainText("234,56");
      await expect(p.locator(".csvScope")).toContainText("Gefiltert · 3 von 4");
      await dialog.getByLabel("Download", { exact: true }).selectOption("rows");
      const csv = (await save(p, "CSV", "records-" + width)).toString("utf8");
      expect(csv).toContain("002;Nord;-1.000,00");
      expect(csv).toContain("'=2+2");
      expect(csv).not.toContain("Lieferung");
      await save(p, "TSV", "records-" + width);
      await save(p, "XLSX", "records-" + width);
      await shot(p, "filtered-" + width);
      expect(uploads).toHaveLength(2);
      expect(errors).toEqual([]);
    },
  );
  test(
    "TSV ohne Kopfzeile, Auswahl und keine falsche Übernahme " + width,
    async ({ page: p }) => {
      const { errors } = await setup(p, width);
      const second = data(width)[1];
      await p.locator(".chat input[type=file][multiple]").setInputFiles(second);
      const preview = p.getByRole("region", { name: "Importvorschau" });
      await expect(preview).toContainText("West");
      await p.getByLabel("Erste Zeile als Kopfzeile verwenden").uncheck();
      await p.getByLabel("Dezimalzeichen").selectOption(".");
      await expect(preview).toContainText("1.05");
      await button(p, "Importieren").click();
      await p
        .locator(".chat .fileTagOpen")
        .filter({ hasText: second.name })
        .click();
      const address = p.getByLabel("Zelladresse", { exact: true });
      await address.fill("A1:B2");
      await address.press("Enter");
      await tools(p);
      await summary(p).click();
      await expect(p.locator(".csvTotal")).toContainText("3,15");
      await p.getByLabel(/Nur markierte Zeilen/).uncheck();
      await expect(p.locator(".csvTotal")).toContainText("6,45");
      await p.getByLabel("Diagrammtyp").selectOption("pie");
      await save(p, "XLSX", "tsv-" + width);
      // Move to the address field in the same turn in which the dialog leaves
      // the DOM. A delayed focus restoration must not undo the next action.
      if (width === 1366)
        await address.evaluate((field) => {
          const dialog = document.querySelector('[role="dialog"]')!;
          const observer = new MutationObserver(() => {
            if (dialog.isConnected) return;
            observer.disconnect();
            field.focus();
            window.setTimeout(
              () =>
                field.setAttribute(
                  "data-focus-after-close",
                  String(document.activeElement === field),
                ),
              0,
            );
          });
          observer.observe(document.body, { childList: true, subtree: true });
        });
      await p.keyboard.press("Escape");
      if (width === 1366) {
        await expect(address).toHaveAttribute("data-focus-after-close", "true");
        await expect(address).toBeFocused();
      } else {
        await expect(summary(p)).toBeFocused();
      }
      await address.fill("A1");
      await address.press("Enter");
      const edit = p.getByLabel("Formelzeile", { exact: true });
      await expect(p.locator(".cells .cursor")).toBeFocused();
      await expect(edit).toHaveValue("Ost");
      await edit.click();
      await edit.press("End");
      await edit.press("Shift+Enter");
      await expect(edit).toHaveValue("Ost\n");
      await edit.pressSequentially("Mitte");
      await expect(edit).toHaveValue("Ost\nMitte");
      await edit.press("Escape");
      await expect(edit).toHaveValue("Ost");
      await address.fill("B2");
      await address.press("Enter");
      await expect(p.locator(".cells [data-cell=B2]")).toBeFocused();
      await tools(p);
      await button(p, "Sortieren").click();
      await p.getByRole("menuitem", { name: "Absteigend" }).click();
      await expect(p.locator(".cells [data-cell=B1]")).toHaveAttribute(
        "title",
        "B1 · 3.30",
      );
      await expect(summary(p)).toHaveCount(0);
      await button(p, "Speichern").click();
      const request = p.waitForResponse((r) => r.url().endsWith("/commit"));
      await button(p, "Version speichern").click();
      expect((await request).ok()).toBe(true);
      await expect(p.locator(".cells [data-cell=B1]")).toHaveAttribute(
        "title",
        "B1 · 3.30",
      );
      await tools(p);
      await summary(p).click();
      await expect(p.locator(".csvScope")).toContainText("v2");
      await expect(p.locator(".csvTotal")).toContainText("6,45");
      expect(errors).toEqual([]);
    },
  );
}

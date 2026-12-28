import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { login } from "./ui/support";

const root = ".local/document-checks/";
const filePath = (name: string) => root + "fixtures/" + name;
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const upload = (p: Page) => p.locator(".chat input[type=file][multiple]");
const source = (p: Page, name: string) =>
  p
    .locator(".reply .documentSources")
    .getByRole("button", { name, exact: true })
    .last();
const cell = (p: Page, name: string) =>
  p.locator('.editor [data-cell="' + name + '"]');

async function question(p: Page, text: string) {
  const box = p.getByLabel("Nachricht", { exact: true });
  await box.fill(text);
  await box.press("Enter");
}
async function capture(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    )
    .toBe(true);
  await p.screenshot({ path: root + name + ".png", animations: "disabled" });
}
async function open(p: Page, width = 1440) {
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewportSize({ width, height: width < 600 ? 800 : 900 });
  await login(p);
  return errors;
}

test("T11 · versioned cell references, draft isolation and direct return", async ({
  page: p,
}) => {
  const errors = await open(p);
  await upload(p).setInputFiles(filePath("Kosten.xlsx"));
  await expect(cell(p, "D5")).toContainText("3.300");
  await cell(p, "C3").click();
  await button(p, "Mit KI bearbeiten").click();
  await question(
    p,
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
  );
  await button(p, "Änderungen prüfen").click();
  await expect(p.locator(".diff")).toHaveCount(4);
  await button(p, "Annehmen").click();
  await button(p, "Version speichern").click();
  await expect(cell(p, "D5")).toContainText("3.360");
  await expect(p.locator(".docHead")).toContainText("v2");
  await cell(p, "C3").click();
  await button(p, "Im Chat fragen").click();
  await question(p, "Warum sind das 60 Euro mehr?");
  const price = source(p, "Kosten.xlsx · v2 · Planung!C3");
  const count = source(p, "Kosten.xlsx · v2 · Planung!B3");
  await expect(price).toBeVisible();
  await expect(count).toBeVisible();
  // Hold a real draft save in flight to verify the unsaved-changes guard.
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  let blocked!: () => void;
  const active = new Promise<void>((done) => {
    blocked = done;
  });
  await p.route("**/api/drafts/edit*", async (route) => {
    if (route.request().method() === "PUT") {
      blocked();
      await gate;
    }
    await route.continue();
  });
  await cell(p, "B3").dblclick();
  await p.getByLabel("Zellwert").fill("5");
  await p.getByLabel("Zellwert").press("Enter");
  await active;
  await expect(cell(p, "D5")).toContainText("3.525");
  const alert = p.waitForEvent("dialog");
  const click = price.click();
  const confirm = await alert;
  expect(confirm.message()).toContain("noch nicht gesichert");
  await confirm.dismiss();
  await click;
  await expect(cell(p, "D5")).toContainText("3.525");
  release();
  await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
  await price.click();
  await expect(p.locator(".docHead")).toContainText("Quelle · v2");
  await expect(cell(p, "C3")).toHaveAttribute("aria-selected", "true");
  await expect(cell(p, "C3")).toContainText("165");
  await expect(cell(p, "D5")).toContainText("3.360");
  await expect(button(p, "Speichern")).toHaveCount(0);
  await button(p, "Zur Datei und meinen Entwürfen").click();
  await expect(cell(p, "D5")).toContainText("3.525");
  await button(p, "Speichern").click();
  await button(p, "Version speichern").click();
  await expect(p.locator(".docHead")).toContainText("v3");
  await price.click();
  await expect(p.locator(".docHead")).toContainText("v2 · Historisch");
  await expect(cell(p, "C3")).toHaveAttribute("aria-selected", "true");
  await expect(cell(p, "C3")).toBeInViewport();
  await expect(cell(p, "D5")).toContainText("3.360");
  await expect(
    p.getByText("Version gesichert · v3", { exact: true }),
  ).toBeHidden();
  await capture(p, "historical-c3");
  await count.click();
  await expect(cell(p, "B3")).toHaveAttribute("aria-selected", "true");
  await expect(cell(p, "B3")).toContainText("4");
  await expect(p.locator(".docFoot")).toContainText("Planung!B3");
  await cell(p, "A1").click();
  await count.click();
  await expect(cell(p, "B3")).toHaveAttribute("aria-selected", "true");
  await button(p, "Aktuellen Stand öffnen · v3").click();
  await expect(cell(p, "B3")).toContainText("5");
  await expect(cell(p, "D5")).toContainText("3.525");
  expect(errors).toEqual([]);
});

test("T11 · late cell on another sheet and beyond both grid windows", async ({
  page: p,
}) => {
  const errors = await open(p);
  await upload(p).setInputFiles(filePath("Regionen.xlsx"));
  await expect(p.getByRole("grid", { name: "Übersicht" })).toBeVisible();
  await question(p, "Wo ist der Prüfpunkt?");
  await source(p, "Regionen.xlsx · v1 · Plan!West (2026)!AA173").click();
  await expect(p.getByRole("grid", { name: "Plan!West (2026)" })).toBeVisible();
  await expect(cell(p, "AA173")).toHaveAttribute("aria-selected", "true");
  await expect(cell(p, "AA173")).toBeInViewport({ ratio: 0.95 });
  await expect(p.getByLabel("Zelladresse")).toHaveValue("AA173");
  await expect(p.getByLabel("Formelzeile")).toHaveValue("Prüfpunkt");
  await capture(p, "late-cell");
  await p.locator(".documentSources summary").click();
  await p.getByLabel("Fundstellen filtern").fill("A104");
  await source(p, "Regionen.xlsx · v1 · Übersicht!A104").click();
  await expect(cell(p, "A104")).toHaveAttribute("aria-selected", "true");
  await expect(cell(p, "A104")).toBeInViewport({ ratio: 0.95 });
  // Simulate server-side revocation immediately after a successful read.
  await p.route("**/api/files/*/view?rev=1", (route) =>
    route.fulfill({ status: 404, json: { detail: "Eintrag nicht verfügbar" } }),
  );
  await source(p, "Regionen.xlsx · v1 · Plan!West (2026)!AA173").click();
  await expect(p.getByRole("alert")).toContainText("Eintrag nicht verfügbar");
  await expect(p.getByRole("grid")).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const width of [1440, 360]) {
  test(
    "T14 · return to the OCR page from an unselected PDF " + width,
    async ({ page: p }) => {
      const errors = await open(p, width);
      const calls: number[] = [];
      p.on("request", (r) => {
        if (r.url().endsWith("/ocr")) calls.push(r.postDataJSON().page);
      });
      await upload(p).setInputFiles(filePath("Belege.pdf"));
      const picker = p.getByLabel("PDF-Seite", { exact: true });
      await expect(picker).toHaveValue("1");
      await picker.selectOption("2");
      await button(p, "Lokale OCR · Seite 2").click();
      await expect(p.locator(".recognition pre")).toContainText(
        "Gesamt 660 EUR",
      );
      await expect(p.locator(".editor > .notice")).toHaveCount(0);
      await picker.selectOption("3");
      await expect(p.locator(".recognition pre")).toContainText("Abschluss");
      await button(p, "Datei schließen").click();
      // Attachment from upload has no selection. The server confirms PDF2 as an OCR location.
      await question(p, "Welcher Betrag steht auf dem Beleg?");
      const receipt = source(p, "Belege.pdf · v1 · Seite 2 · OCR");
      await expect(receipt).toBeVisible();
      await receipt.click();
      await expect(picker).toHaveValue("2");
      await expect(p.locator(".docHead")).toContainText("Quelle · v1");
      await expect(p.locator(".docFoot")).toContainText("PDF2");
      const visible = p.locator(".pdfPage img");
      await expect(visible).toHaveAttribute("src", /rev=1&page=2$/);
      await expect
        .poll(() =>
          visible.evaluate((img: HTMLImageElement) => img.naturalWidth),
        )
        .toBeGreaterThan(300);
      await expect(p.locator(".recognition pre")).toContainText("Beleg 4518");
      await expect(p.locator(".recognition pre")).toBeInViewport();
      await expect(p.locator(".pdfScroll")).toHaveAttribute(
        "data-source",
        "true",
      );
      await capture(p, "ocr-source-" + width);
      await picker.selectOption("1");
      await expect(p.locator(".recognition pre")).toContainText("Einkauf");
      await expect(p.locator(".recognition summary")).not.toContainText("OCR");
      expect(calls).toEqual([2]);
      expect(errors).toEqual([]);
    },
  );
}

test("T14 · scan queue, native footer, blank page retry and partial success", async ({
  page: p,
}) => {
  const errors = await open(p);
  const started: number[] = [];
  let active = 0,
    peak = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/ocr")) {
      started.push(r.postDataJSON().page);
      peak = Math.max(peak, ++active);
    }
  });
  p.on("response", (r) => {
    if (r.url().endsWith("/ocr")) active--;
  });
  await upload(p).setInputFiles(filePath("Konvolut.pdf"));
  await button(p, "Alle Scans lesen (3)").click();
  await expect(p.locator(".pdfError")).toContainText("Seite 5", {
    timeout: 24000,
  });
  await expect(p.locator(".pdfError")).toContainText("Kein lesbarer Text");
  await capture(p, "blank-page");
  await button(p, "OCR wiederholen · Seite 5").click();
  await expect(p.locator(".pdfError")).toContainText("Seite 5");
  await button(p, "Seite 4 · OCR").click();
  await expect(p.locator(".recognition pre")).toContainText("Gesamt 300 EUR");
  expect(
    (await p.locator(".recognition pre").innerText()).split("Blatt vier"),
  ).toHaveLength(2);
  await button(p, "Seite 2 · OCR").click();
  await expect(p.locator(".recognition pre")).toContainText("Gesamt 660 EUR");
  expect(started).toEqual([2, 4, 5, 5]);
  expect(peak).toBe(1);
  expect(errors).toEqual([]);
});

test("T14 · stopping the page queue leaves the remaining scans untouched", async ({
  page: p,
}) => {
  const errors = await open(p);
  const started: number[] = [];
  let resume!: () => void;
  const gate = new Promise<void>((done) => {
    resume = done;
  });
  await p.route("**/api/files/*/ocr", async (route) => {
    started.push(route.request().postDataJSON().page);
    await gate;
    await route.continue();
  });
  await upload(p).setInputFiles(filePath("Konvolut.pdf"));
  await button(p, "Alle Scans lesen (3)").click();
  await button(p, "Nach dieser Seite stoppen").click();
  resume();
  await expect(button(p, "Alle Scans lesen (2)")).toBeVisible();
  await expect(p.locator(".recognition pre")).toContainText("Beleg 4518");
  expect(started).toEqual([2]);
  expect(errors).toEqual([]);
});

test("T14 · picture OCR stays visible after reopening and never calls a model", async ({
  page: p,
}) => {
  const errors = await open(p);
  const calls: string[] = [];
  p.on("request", (r) => {
    if (/\/(ocr|send|plan|helpers)\b/.test(r.url()))
      calls.push(r.url().split("/").at(-1)!);
  });
  await upload(p).setInputFiles(filePath("Beleg.png"));
  await button(p, "Text erkennen (OCR)").click();
  await expect(p.getByRole("dialog")).toContainText("Gesamt 660 EUR");
  await p.keyboard.press("Escape");
  await button(p, "Datei schließen").click();
  await p
    .locator(".chiprow")
    .getByRole("button", { name: /Beleg.png.*v1/ })
    .click();
  await expect(p.locator(".recognition pre")).toContainText("Beleg 4518");
  expect(calls).toEqual(["ocr"]);
  expect(errors).toEqual([]);
});

test("T14 · individual status for a real inactive macro part and damaged, locked or unsupported documents", async ({
  page: p,
}) => {
  const errors = await open(p);
  const results: number[] = [];
  p.on("response", (r) => {
    if (r.request().method() === "POST" && r.url().endsWith("/files"))
      results.push(r.status());
  });
  await upload(p).setInputFiles([
    {
      name: "Defekt.docx",
      mimeType: "application/octet-stream",
      buffer: Buffer.from([80, 75, 3, 4]),
    },
    ...["Gesperrt.pdf", "Inaktiv.xlsx", "Test.xlsm"].map((name) => ({
      name,
      mimeType: "application/octet-stream",
      buffer: readFileSync(
        filePath(name === "Test.xlsm" ? "Inaktiv.xlsx" : name),
      ),
    })),
  ]);
  await expect.poll(() => results.length).toBe(4);
  expect(results.sort()).toEqual([415, 422, 422, 422]);
  await expect(p.locator(".chiprow")).toContainText(
    "Makrokomponenten gesperrt",
  );
  await expect(p.locator(".chiprow")).toContainText("PDF geschützt");
  await expect(p.locator(".chiprow")).toContainText("beschädigt");
  await expect(p.locator(".editor")).toHaveCount(0);
  await p
    .locator(".chiprow")
    .getByText(/Inaktiv.xlsx.*Makrokomponenten/)
    .scrollIntoViewIfNeeded();
  await capture(p, "rejections");
  expect(errors).toEqual([]);
});

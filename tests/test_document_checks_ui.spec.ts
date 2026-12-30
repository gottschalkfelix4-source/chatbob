import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { login } from "./ui/support";

const root = ".local/document-checks/";
const filePath = (name: string) => root + "fixtures/" + name;
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const upload = (p: Page) => p.locator(".chat input[type=file][multiple]");
async function openAttachment(p: Page, name: string) {
  await upload(p).setInputFiles(filePath(name));
  const chip = p.locator(".chiprow .fileTagOpen").filter({ hasText: name });
  await expect(chip).toBeVisible();
  await expect(p.locator(".editor")).toHaveCount(0);
  await chip.click();
}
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
  // The synthetic account is reused between browser contexts. A rejected
  // upload is intentionally recoverable, so start each case with an empty draft.
  const reset = await p.request.put("./api/drafts/home:new:base", {
    headers: { "X-Chatbob": "1" },
    data: {},
  });
  expect(reset.ok()).toBe(true);
  await p.reload();
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeEditable();
  return errors;
}

test("T11 · versioned cell references, draft isolation and direct return", async ({
  page: p,
}) => {
  const errors = await open(p);
  await openAttachment(p, "Kosten.xlsx");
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
  const difference = p.locator(".documentSources .sourceDifference");
  await expect(difference).toContainText("Lokal nachgerechnet");
  await expect(difference).toContainText("+60,00 €");
  await expect(difference).toContainText(
    "Einzelpreis 150,00 € → 165,00 € · Menge 4 (unverändert)",
  );
  await expect(difference).toContainText("4 × (165,00 € − 150,00 €)");
  await expect(difference).toContainText("Kosten.xlsx · v1 → v2 · Planung!D5");
  await difference.scrollIntoViewIfNeeded();
  await p.screenshot({
    path: root + "price-impact.png",
    animations: "disabled",
  });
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
  await openAttachment(p, "Regionen.xlsx");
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
      await openAttachment(p, "Belege.pdf");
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
      const render = p.waitForResponse(
        (r) => r.url().endsWith("/preview?rev=1&page=2") && r.ok(),
      );
      await receipt.click();
      await expect(picker).toHaveValue("2");
      await expect(p.locator(".docHead")).toContainText("Quelle · v1");
      await expect(p.locator(".docFoot")).toContainText("PDF2");
      const visible = p.locator(".pdfPage img");
      const preview = await render;
      const bytes = await preview.body();
      await expect(visible).toHaveAttribute("src", /^blob:/);
      // This UI allows blobs for images only. Compare the decoded pixels
      // without changing the app's network policy or fetching a blob URL.
      const matches = await visible.evaluate(
        async (img: HTMLImageElement, encoded) => {
          await img.decode();
          const expected = await createImageBitmap(
            new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], {
              type: "image/png",
            }),
          );
          try {
            if (
              img.naturalWidth !== expected.width ||
              img.naturalHeight !== expected.height
            )
              return false;
            function pixels(frame: CanvasImageSource) {
              const canvas = document.createElement("canvas");
              canvas.width = expected.width;
              canvas.height = expected.height;
              const ctx = canvas.getContext("2d")!;
              ctx.drawImage(frame, 0, 0);
              return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            }
            const shown = pixels(img),
              delivered = pixels(expected);
            return delivered.every((value, i) => value === shown[i]);
          } finally {
            expected.close();
          }
        },
        bytes.toString("base64"),
      );
      expect(matches).toBe(true);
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
  await openAttachment(p, "Konvolut.pdf");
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
  await openAttachment(p, "Konvolut.pdf");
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
  await openAttachment(p, "Beleg.png");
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
  p.on("response", async (r) => {
    if (r.request().method() === "POST" && r.url().endsWith("/files")) {
      expect(r.headers()["content-type"]).toContain("application/x-ndjson");
      const events = (await r.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(events.at(-1)?.phase).toBe("failed");
      expect(events.some((row) => row.phase === "ready")).toBe(false);
      results.push(events.at(-1).status);
    }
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

for (const width of [1440, 360]) {
  test(
    "T11 · Diagrammtitel in der Arbeitsmappe bearbeiten " + width,
    async ({ page: p }) => {
      const errors = await open(p, width);
      await openAttachment(p, "Kosten.xlsx");
      const chart = button(p, "Diagramm auswählen · Kosten je Posten");
      await expect(chart).toBeVisible();
      await expect(chart).toBeInViewport();
      await chart.click();
      const title = p.getByLabel("Diagrammtitel", { exact: true });
      await expect(title).toHaveValue("Kosten je Posten");
      await expect(p.locator(".docFoot")).toContainText("Planung!Diagramm 1");
      await button(p, "Datentabelle").click();
      await expect(p.locator(".workChart table")).toContainText("Speicher600");
      await button(p, "Datentabelle").click();
      await capture(p, "chart-" + width);
      if (width === 360) {
        await title.fill("Kosten im Oktober");
        await title.press("Enter");
        await expect(
          button(p, "Diagramm auswählen · Kosten im Oktober"),
        ).toBeVisible();
        await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
        await button(p, "Rückgängig").click();
        await expect(chart).toBeVisible();
        await expect(title).toHaveValue("Kosten je Posten");
      } else {
        await button(p, "Mit KI bearbeiten").click();
        await expect(p.locator(".chiprow")).toContainText("Planung!Diagramm 1");
        await question(p, "Ändere den Diagrammtitel in Investitionen.");
        const review = button(p, "Änderungen prüfen");
        const accept = button(p, "Annehmen");
        await expect(review.or(accept).first()).toBeVisible();
        if (!(await accept.isVisible())) await review.click();
        await expect(accept).toBeEnabled();
        await expect(p.locator(".diff")).toHaveCount(1);
        await button(p, "Annehmen").click();
        await button(p, "Version speichern").click();
        await expect(p.locator(".docHead")).toContainText("v2");
        await expect(
          button(p, "Diagramm auswählen · Investitionen"),
        ).toBeVisible();
        await expect(cell(p, "D5")).toContainText("3.300");
      }
      await button(p, "Diagramme ausblenden").click();
      await expect(p.locator(".chartDock")).toHaveCount(0);
      await button(p, "Diagramme einblenden").click();
      await expect(p.locator(".chartDock")).toBeVisible();
      expect(errors).toEqual([]);
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "T12 · Tabellenauswahl, Drag, Diagramm und Präsentation " + width,
    async ({ page: p }) => {
      test.setTimeout(80000);
      const errors = await open(p, width);
      await openAttachment(p, "Einkauf.pptx");
      const strip = p.locator(".slideStrip button");
      const tools = p.locator(".editor .formatBar");
      const more = tools.getByRole("button", { name: "Mehr", exact: true });
      const notes = p.getByLabel("Notizen", { exact: true });
      await strip.nth(2).click();
      await expect(notes).toHaveValue("Vertrauliche Notiz 3");
      const table = p.locator(".slideTable");
      await table.getByRole("button", { name: /12 Pakete/ }).click();
      const field = p.getByLabel("Zelltext 2, 2");
      await expect(field).toHaveValue("12 Pakete");
      if (width === 1440) {
        await button(p, "Mit KI bearbeiten").click();
        await expect(p.locator(".chiprow")).toContainText("S258.3.r2c2");
        await question(p, "Ändere die markierte Zelle auf 14 Pakete.");
        const review = button(p, "Änderungen prüfen"),
          accept = button(p, "Annehmen");
        await expect(review.or(accept).first()).toBeVisible();
        if (!(await accept.isVisible())) await review.click();
        await expect(accept).toBeEnabled();
        await expect(p.locator(".diff")).toHaveCount(1);
        await expect(p.locator(".diff")).toContainText("14 Pakete");
        await accept.click();
        await button(p, "Version speichern").click();
        await expect(p.locator(".docHead")).toContainText("v2");
        await expect(table).toContainText("14 Pakete");
        await strip.nth(2).dragTo(strip.nth(0));
      } else {
        await field.fill("14 Pakete");
        await field.blur();
        await expect(table).toContainText("14 Pakete");
        await button(p, "Nach vorne").click();
        await expect(strip.nth(1)).toContainText("Folie 3");
        await button(p, "Nach vorne").click();
      }
      await expect(strip.nth(0)).toContainText("Folie 3");
      await expect(notes).toHaveValue("Vertrauliche Notiz 3");
      const layout = p.getByLabel("Layout für neue Folie");
      await layout.selectOption({ index: 7 });
      await button(p, "Neue Folie").click();
      await expect(strip).toHaveCount(4);
      await expect(strip.nth(3)).toHaveAttribute("aria-pressed", "true");
      await expect(p.locator(".slideCanvas .slideObject")).toHaveCount(0);
      await more.click();
      await p.getByRole("menuitem", { name: "Diagramm einfügen" }).click();
      const dialog = p.getByRole("dialog");
      await dialog.getByLabel("Diagrammtitel").fill("Saldo");
      await dialog.getByLabel("Bezeichnung 1").fill("Lager");
      await dialog.getByLabel("Bezeichnung 2").fill("Kabel");
      await dialog.getByLabel("Wert 1").fill("-12,5");
      await dialog.getByLabel("Wert 2").fill("24");
      await dialog.getByRole("button", { name: "Diagramm einfügen" }).click();
      await expect(p.locator(".slideChartRow")).toHaveCount(2);
      await expect(p.locator(".slideChartRow").first()).toContainText("-12,5");
      await expect(button(p, "Mit KI bearbeiten")).toHaveCount(0);
      const frame = p.locator(".slideCanvas .slideObject").first();
      const first = (await frame.boundingBox())!;
      await button(p, "Objekt verkleinern").click();
      await expect
        .poll(async () => (await frame.boundingBox())!.width)
        .toBeLessThan(first.width * 0.95);
      if (width === 1440) {
        const x = first.x + first.width * 0.3,
          y = first.y + first.height * 0.4;
        await p.mouse.move(x, y);
        await p.mouse.down();
        await p.mouse.move(x + 18, y - 25, { steps: 10 });
        await p.mouse.up();
        await expect
          .poll(async () => (await frame.boundingBox())!.x)
          .toBeGreaterThan(first.x + 15);
      }
      const point = p.getByLabel("Diagrammwert · Lager");
      await point.fill("-19,75");
      await point.press("Enter");
      await expect(p.locator(".slideChartRow").first()).toContainText("-19,75");
      await expect(p.locator(".slideMini")).toHaveCount(4);
      await capture(p, "slide-chart-" + width);
      await button(p, "Speichern").click();
      await button(p, "Version speichern").click();
      await expect(p.locator(".docHead")).toContainText(
        width === 1440 ? "v3" : "v2",
      );
      await expect(p.locator(".slideChartRow")).toHaveCount(2);
      await expect(point).toHaveValue("-19,75");
      await button(p, "Präsentieren").click();
      await expect(dialog).toContainText("Saldo");
      await p.keyboard.press("Home");
      await expect(dialog).toContainText("14 Pakete");
      await p.keyboard.press("ArrowRight");
      await expect(dialog).toContainText("Folie 1");
      await p.keyboard.press("End");
      await expect(dialog).toContainText("Saldo");
      if (width === 1440) {
        await button(p, "Vollbild").click();
        await expect(button(p, "Vollbild beenden")).toBeVisible();
        await button(p, "Vollbild beenden").click();
        await expect(button(p, "Vollbild")).toBeVisible();
      }
      await p.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await more.click();
      await p.getByRole("menuitem", { name: "Tabelle einfügen" }).click();
      await dialog.locator("textarea").fill("Projekt\tStand\nNord\t50 %");
      await dialog
        .getByRole("button", { name: "Einfügen", exact: true })
        .click();
      await expect(table).toContainText("Nord");
      await expect(p.getByLabel("Zelltext 1, 1")).toHaveValue("Projekt");
      await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
      expect(errors).toEqual([]);
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "T11 · Auswahlaktion bewahrt Eingabe bis zum Senden " + width,
    async ({ page: p }) => {
      const errors = await open(p, width);
      const input = p.getByLabel("Nachricht", { exact: true });
      const sends: string[] = [];
      p.on("request", (r) => {
        if (r.method() === "POST" && /\/api\/chat(?:\/|$)/.test(r.url()))
          sends.push(r.url());
      });
      await input.fill("Behalte die Währung bei.");
      await openAttachment(p, "Kosten.xlsx");
      await cell(p, "D5").click();
      await button(p, "Aktionen zur Auswahl").click();
      await expect(
        p.getByRole("menuitem", { name: "Formel erklären" }),
      ).toBeVisible();
      await p.getByRole("menuitem", { name: "Formel korrigieren" }).click();
      await expect(input).toHaveValue(
        /^Behalte die Währung bei\.\nKorrigiere ausschließlich die markierte Formel\./,
      );
      await expect(input).toBeFocused();
      await expect(p.locator(".chiprow")).toContainText("Planung!D5");
      expect(sends).toEqual([]);
      expect(errors).toEqual([]);
    },
  );
}

for (const width of [1440, 360]) {
  test("T11 · Lokale Summe über 1200 Zeilen " + width, async ({ page: p }) => {
    const errors = await open(p, width);
    await openAttachment(p, "Umsatz.xlsx");
    await expect(cell(p, "B2")).toBeVisible();
    if (width === 360)
      await p
        .getByRole("tab", { name: "Chat", exact: true })
        .or(button(p, "Chat"))
        .first()
        .click();
    await question(p, "Wie hoch ist die Summe aller Werte in Spalte B?");
    const result = p.locator(".sourceCalculation");
    await expect(result).toHaveCount(1);
    await expect(result).toContainText("23.860,20");
    await expect(p.locator(".reply.revealing")).toHaveCount(0);
    await expect(result).toContainText("1.200 Werte");
    await expect(result).toContainText("Projekt A!B2:B1201");
    await capture(p, "table-result-" + width);
    await result.click();
    await expect(p.locator(".sheetStats:visible")).toContainText("B2:B1201");
    await expect(p.locator(".sheetStats:visible")).toContainText("23.860,2");
    await expect(button(p, "Mit KI bearbeiten")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

for (const width of [1440, 360]) {
  test(
    "T10 · Word-Auswahl, Tabelle, Kommentare und Link " + width,
    async ({ page: p }) => {
      const errors = await open(p, width);
      const external: string[] = [];
      p.on("request", (r) => {
        if (new URL(r.url()).hostname === "example.test")
          external.push(r.url());
      });
      await openAttachment(p, "Einkauf.docx");
      const paper = p.locator(".wordPage");
      const toolbar = p.locator(".wordBar");
      const btn = (name: string) =>
        toolbar.getByRole("button", { name, exact: true });
      const grid = paper.getByRole("table", { name: "Tabelle 1" });
      await expect(grid).toBeVisible();
      await expect(grid.locator('td[colspan="3"]')).toHaveText(/Bedarf/);
      await expect(grid.locator('td[rowspan="2"]')).toHaveText(/Büro/);
      const row = paper.locator('[data-anchor="P2"]');
      await row.click();
      const field = row.getByRole("textbox");
      const select = async (word: string) => {
        await field.focus();
        await field.evaluate((el: HTMLTextAreaElement, word) => {
          const pos = el.value.indexOf(word);
          el.setSelectionRange(pos, pos + word.length);
        }, word);
        await expect
          .poll(() =>
            field.evaluate((el: HTMLTextAreaElement) =>
              el.value.slice(el.selectionStart, el.selectionEnd),
            ),
          )
          .toBe(word);
      };
      await select("enthält Papier");
      await expect
        .poll(() =>
          row
            .locator("mark")
            .allTextContents()
            .then((s) => s.join("")),
        )
        .toBe("enthält Papier");
      await btn("Kursiv").click();
      await expect(row.locator("em")).toHaveCount(2);
      await expect(row.locator("em strong")).toHaveText("Papier");
      const more = async (name: string) => {
        await btn("Einfügen").click();
        await p.getByRole("menuitem", { name, exact: true }).click();
      };
      const d = p.getByRole("dialog");
      const insert = async () =>
        d.getByRole("button", { name: "Einfügen", exact: true }).click();
      await select("Stifte");
      await more("Kommentar");
      await expect(d.locator("q")).toHaveText("Stifte");
      await d.getByRole("textbox").fill("Lieferzeit prüfen");
      await insert();
      await expect(paper.locator(".wordComments")).toContainText(
        "Lieferzeit prüfen",
      );
      await select("Lieferung");
      await more("Link");
      await expect(d.locator("q")).toHaveText("Lieferung");
      await d.getByRole("textbox").fill("https://example.test/packliste");
      await insert();
      await expect(row.locator(".wordLink")).toHaveText("Lieferung");
      await grid.locator('[data-anchor="T1.R3C3.P1"]').click();
      await grid.getByRole("textbox").fill("18");
      await grid.getByRole("textbox").blur();
      await expect(button(p, "Speichern")).toBeEnabled();
      await more("Tabelle");
      await d
        .getByRole("textbox")
        .fill("Posten\tKosten\nPapier\t32,00 €\nStifte\t12,00 €");
      await insert();
      await expect(
        paper.getByRole("table", { name: "Tabelle 2" }),
      ).toContainText("32,00 €");
      await button(p, "Speichern").click();
      await button(p, "Version speichern").click();
      await expect(p.locator(".docHead")).toContainText("v2");
      await expect(p.locator(".chiprow .fileTagOpen")).toContainText("v2");
      await btn("Lesen").click();
      await expect(row.locator("em strong")).toHaveText("Papier");
      await expect(grid.locator('[data-anchor="T1.R3C3.P1"]')).toContainText(
        "18",
      );
      await expect(paper.locator(".wordComments")).toContainText(
        "Lieferzeit prüfen",
      );
      await row.scrollIntoViewIfNeeded();
      await expect(
        p.getByText("Version gesichert · v2", { exact: true }),
      ).toHaveCount(0, { timeout: 10000 });
      expect(
        await grid.evaluate(
          (el) => el.clientWidth <= el.parentElement!.clientWidth + 1,
        ),
      ).toBeTruthy();
      await capture(p, "word-table-" + width);
      await paper.locator(".commentNote .link").click();
      await expect(row).toHaveClass(/selected/);
      await expect(p.locator(".wordAddresses")).toContainText(
        "https://example.test/packliste",
      );
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "T11 · Sortieren mit Formeln und gefilterte Auswahl " + width,
    async ({ page: p }) => {
      const errors = await open(p, width);
      await openAttachment(p, "Kosten.xlsx");
      await expect(cell(p, "D5")).toContainText("3.300");
      const address = p.getByLabel("Zelladresse", { exact: true });
      const choose = async (adr: string) => {
        await address.fill(adr);
        await address.press("Enter");
        await expect(address).toHaveValue(adr);
      };
      const stats = p.locator(".sheetStats");
      const compact = button(p, "Tabellenwerkzeuge");
      if (await compact.isVisible()) await compact.click();
      await choose("D2:D4");
      await expect(stats).toContainText("3.300");
      await button(p, "Spalte filtern A · Posten").click();
      await p.getByLabel("Zeilen filtern").fill("Speicher");
      await expect(cell(p, "A2")).toHaveCount(0);
      await expect(stats).toContainText("2 ausgeblendete Zeilen");
      await expect(stats).toContainText("Σ 600");
      await button(p, "Diagramm der Auswahl").click();
      const modal = p.getByRole("dialog");
      await expect(modal).toContainText("1 numerischer Wert");
      await p.keyboard.press("Escape");
      await button(p, "Filter schließen").click();
      await expect(stats).toContainText("Σ 3.300");
      await choose("D3");
      await button(p, "Sortieren").click();
      await expect(modal).toContainText("Planung!A2:D4");
      await expect(modal.getByLabel("Sortieren nach")).toHaveValue("4");
      await capture(p, "sort-" + width);
      await button(p, "Sortierung prüfen").click();
      await expect(cell(p, "D2")).toContainText("300");
      await expect(cell(p, "A2")).toContainText("Netzwerk");
      await expect(cell(p, "A4")).toContainText("Server");
      await button(p, "Speichern").click();
      await button(p, "Version speichern").click();
      await expect(p.locator(".docHead")).toContainText("v2");
      await expect(p.locator(".chiprow .fileTagOpen")).toContainText("v2");
      await expect(cell(p, "D5")).toContainText("3.300");
      await choose("D2");
      await expect(p.getByLabel("Formelzeile")).toHaveValue("=B2*C2");
      await button(p, "Bericht").click();
      await expect(cell(p, "B1")).toContainText("3.300");
      expect(errors).toEqual([]);
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "Mehrere Uploads bleiben im Chat und erhalten das offene Dokument " + width,
    async ({ page: p }) => {
      const errors = await open(p, width);
      const calls: string[] = [];
      p.on("request", (r) => {
        if (/\/api\/(?:send|plan|files\/[^/]+\/view)(?:\?|$)/.test(r.url()))
          calls.push(r.url());
      });
      const box = p.getByLabel("Nachricht", { exact: true });
      const draft = "Bitte prüfe alle Belege";
      await box.fill(draft);
      await upload(p).setInputFiles(
        ["Kosten.xlsx", "Einkauf.docx", "Belege.pdf", "Beleg.png"].map(
          filePath,
        ),
      );
      const chips = p.locator(".chiprow .fileTagOpen");
      await expect(chips).toHaveCount(4);
      await expect(box).toBeVisible();
      await expect(box).toHaveValue(draft);
      await expect(p.locator(".editor")).toHaveCount(0);
      expect(calls).toEqual([]);
      await capture(p, "attachments-" + width);
      await chips.filter({ hasText: "Kosten.xlsx" }).click();
      await expect(cell(p, "D5")).toContainText("3.300");
      if (width === 360) await button(p, "Chat").click();
      await upload(p).setInputFiles(filePath("Einkauf.pptx"));
      await expect(chips).toHaveCount(5);
      await expect(box).toBeVisible();
      if (width === 360) await button(p, "Datei").click();
      await expect(p.locator(".docHead")).toContainText("Kosten");
      await expect(cell(p, "D5")).toContainText("3.300");
      expect(errors).toEqual([]);
    },
  );
}
test("Hochgeladene Tabelle ohne Öffnen direkt per Chat bearbeiten", async ({
  page: p,
}) => {
  const errors = await open(p);
  const write = p.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      r.url().includes("/api/drafts/home:new:base") &&
      r.request().postDataJSON().files?.[0]?.rev === 1,
  );
  await upload(p).setInputFiles(filePath("Kosten.xlsx"));
  expect((await write).ok()).toBe(true);
  await p.reload();
  await expect(p.locator(".chiprow .fileTagOpen")).toContainText("Kosten.xlsx");
  const box = p.getByLabel("Nachricht", { exact: true });
  await box.fill(
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
  );
  await expect(p.locator(".chiprow")).toContainText("Bearbeiten · Kosten.xlsx");
  await expect(p.locator(".editor")).toHaveCount(0);
  const send = p.waitForRequest((r) => r.url().endsWith("/api/send"));
  await box.press("Enter");
  expect((await send).postDataJSON()).toMatchObject({
    edit: true,
    files: [{ rev: 1 }],
  });
  await expect(button(p, "Änderungen prüfen")).toBeVisible();
  await expect(p.locator(".diff ins").filter({ hasText: "3360" })).toHaveCount(
    2,
  );
  await p
    .locator("footer")
    .getByRole("button", { name: "Bearbeiten", exact: true })
    .click();
  await expect(cell(p, "D5")).toContainText("3.360");
  expect(errors).toEqual([]);
});

import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";

const root = ".local/pdf-ui/";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });

async function setup(p: Page, width: number) {
  const errors: string[] = [];
  p.on("pageerror", (err) => errors.push(err.message));
  await p.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:18183") return route.continue();
    errors.push(url.hostname);
    return route.abort();
  });
  p.on("request", (r) => {
    if (/\/api\/(send|plan|helpers)\b/.test(r.url())) errors.push(r.url());
  });
  await p.setViewportSize({ width, height: width === 360 ? 800 : 920 });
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
  await p
    .locator(".chat input[type=file][multiple]")
    .setInputFiles(root + (width === 360 ? "Mobil.pdf" : "Anlagen.pdf"));
  const uploaded = p.locator(".chiprow .fileTagOpen");
  await expect(uploaded).toHaveCount(1);
  await expect(p.locator(".pdfPage img")).toHaveCount(0);
  await uploaded.click();
  await expect(p.locator(".pdfPage img")).toBeVisible();
  return errors;
}

async function shot(p: Page, name: string) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await p
      .getByRole("dialog")
      .evaluateAll((ds) => ds.every((d) => d.scrollWidth <= d.clientWidth + 1)),
  ).toBe(true);
  await p.screenshot({ path: root + name + ".png", animations: "disabled" });
}

async function fetchFile(p: Page, label: string, file: string) {
  const event = p.waitForEvent("download");
  await button(p, label).click();
  const download = await event;
  await download.saveAs(root + file);
  expect(await download.failure()).toBeNull();
}

async function drag(p: Page, x: number, y: number, w: number, h: number) {
  const page = p.locator(".pdfPage");
  await page.scrollIntoViewIfNeeded();
  const box = (await page.boundingBox())!;
  await p.mouse.move(box.x + box.width * x, box.y + box.height * y);
  await p.mouse.down();
  await p.mouse.move(
    box.x + box.width * (x + w),
    box.y + box.height * (y + h),
    { steps: 6 },
  );
  await p.mouse.up();
  await expect(page.locator(".mark")).toBeVisible();
}

test("T14 · mixed page OCR, preserved native paragraph, searchable selection and actual downloads", async ({
  page: p,
}) => {
  const errors = await setup(p, 1440);
  const picker = p.getByLabel("PDF-Seite", { exact: true });
  await picker.selectOption("2");
  await expect(p.locator(".pdfWork")).toContainText("Text und möglicher Scan");
  await button(p, "Lokale OCR · Seite 2").click();
  const text = p.locator(".recognition pre");
  await expect(text).toContainText("Beleg 4518", { timeout: 30000 });
  await expect(text).toContainText("Prüfnummer Nord 1749");
  await expect(text).toContainText("660 EUR");
  expect((await text.innerText()).match(/Einkauf Nord/g)).toHaveLength(1);
  await shot(p, "ocr");
  await p
    .locator(".editor")
    .getByRole("button", { name: "Suchen", exact: true })
    .click();
  await p.locator(".editor .find input").fill("Einkauf Nord");
  await expect(picker).toHaveValue("1");
  await expect(p.locator(".recognition mark").first()).toHaveText(
    "Einkauf Nord",
  );
  await button(p, "Nächste Trefferseite").click();
  await expect(picker).toHaveValue("2");
  await button(p, "Auszug").click();
  await button(p, "Suchtreffer (2)").click();
  await button(p, "Text").click();
  await button(p, "Auszug prüfen").click();
  const result = p.locator(".extractResult");
  await expect(result).toContainText("660 EUR");
  await expect(result).not.toContainText("8597");
  await shot(p, "text");
  await fetchFile(p, "TXT", "extracted.txt");
  await fetchFile(p, "PDF speichern", "text.pdf");
  await button(p, "Tabellen").click();
  await button(p, "Auszug prüfen").click();
  await expect(result).toContainText("00017");
  await expect(result).toContainText("=2+2");
  await shot(p, "table");
  await fetchFile(p, "Excel", "table.xlsx");
  await fetchFile(p, "PDF speichern", "table.pdf");
  await button(p, "Seiten").click();
  await button(p, "Auszug prüfen").click();
  await expect(result.locator("img")).toHaveCount(2);
  await expect
    .poll(() =>
      result
        .locator("img")
        .evaluateAll((images) =>
          images.every(
            (element) => (element as HTMLImageElement).naturalWidth > 100,
          ),
        ),
    )
    .toBe(true);
  await shot(p, "pages");
  await fetchFile(p, "PDF speichern", "pages.pdf");
  await p.keyboard.press("Escape");
  await p
    .locator(".editor")
    .getByRole("button", { name: "Suchen", exact: true })
    .click();
  await picker.selectOption("1");
  await expect(p.locator(".pdfPage img")).toBeVisible();
  await drag(p, 0.025, 0.78, 0.46, 0.12);
  await button(p, "Auszug").click();
  await expect(p.getByLabel("Nur Text im markierten Bereich")).toBeChecked();
  await button(p, "Auszug prüfen").click();
  await expect(result.locator("pre")).toHaveText("Kontrollwert 842");
  await fetchFile(p, "PDF speichern", "area.pdf");
  expect(errors).toEqual([]);
});

test("Rotated preview has real proportions, then highlight, note and save v2", async ({
  page: p,
}) => {
  const errors = await setup(p, 1440);
  const img = p.locator(".pdfPage img");
  const rotated = () =>
    img.evaluate((el: HTMLImageElement) => el.naturalWidth < el.naturalHeight);
  await expect.poll(rotated).toBe(false);
  await button(p, "Drehen").click();
  await expect.poll(rotated).toBe(true);
  await expect(button(p, "Auszug")).toBeDisabled();
  // The actual "Kontrollwert 842" label after a quarter turn.
  await drag(p, 0.135, 0.035, 0.063, 0.33);
  const before = await img.getAttribute("src");
  await button(p, "Markieren").click();
  await expect(img).not.toHaveAttribute("src", before!);
  await expect(img).toBeVisible();
  const pixel = await img.evaluate((el: HTMLImageElement) => {
    const area = document.createElement("canvas");
    area.width = el.naturalWidth;
    area.height = el.naturalHeight;
    const g = area.getContext("2d")!;
    g.drawImage(el, 0, 0);
    return [
      ...g.getImageData(area.width * 0.145, area.height * 0.045, 1, 1).data,
    ];
  });
  expect(pixel[0]).toBeGreaterThan(220);
  expect(pixel[2]).toBeLessThan(140);
  await drag(p, 0.46, 0.25, 0.06, 0.12);
  p.once("dialog", (d) => d.accept("Menge prüfen"));
  await button(p, "Kommentieren").click();
  await expect(p.locator(".pdfNotes")).toContainText("Menge prüfen");
  await shot(p, "rotated-draft");
  await button(p, "Speichern").click();
  await expect(button(p, "Version speichern")).toBeDisabled();
  await p.getByRole("checkbox", { name: /Hinweise geprüft.*OCR/ }).check();
  await button(p, "Version speichern").click();
  await expect(p.locator(".docHead")).toContainText("v2");
  await expect.poll(rotated).toBe(true);
  await expect(p.locator(".pdfNotes")).toContainText("Menge prüfen");
  await expect(button(p, "Auszug")).toBeEnabled();
  await drag(p, 0.135, 0.035, 0.063, 0.33);
  await button(p, "Auszug").click();
  await expect(p.getByLabel("Nur Text im markierten Bereich")).toBeChecked();
  await button(p, "Auszug prüfen").click();
  await expect(p.locator(".extractResult pre")).toHaveText("Kontrollwert 842");
  await p.keyboard.press("Escape");
  await button(p, "Bereich auswählen").click();
  await shot(p, "rotated-final");
  expect(errors).toEqual([]);
});

test.describe("Mobile", () => {
  test.use({ hasTouch: true });
  test("Touch reader scroll, selection mode and table extraction", async ({
    page: p,
  }) => {
    const errors = await setup(p, 360);
    const target = p.locator(".pdfPage");
    await expect(target).toHaveAttribute("data-area", "false");
    await button(p, "Bereich auswählen").tap();
    await expect(target).toHaveAttribute("data-area", "true");
    await button(p, "Bereich auswählen").tap();
    await button(p, "Auszug").tap();
    await button(p, "Tabellen").tap();
    await p.getByLabel("Seiten auswählen").fill("0, 4");
    await expect(button(p, "Auszug prüfen")).toBeDisabled();
    await button(p, "Aktuelle Seite").tap();
    await button(p, "Auszug prüfen").tap();
    await expect(p.locator(".extractResult")).toContainText("660,00 EUR");
    await shot(p, "mobile-result");
    await fetchFile(p, "Excel", "mobile.xlsx");
    expect(errors).toEqual([]);
  });
});

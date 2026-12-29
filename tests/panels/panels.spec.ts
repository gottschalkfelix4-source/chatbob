import {
  test,
  expect,
  webkit,
  type Page,
  type Locator,
} from "@playwright/test";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { login } from "../ui/support";
import { audit, button, composer, isolate } from "../accessibility/support";
import { attachment, attachedInChat } from "../chatAttachment";

async function open(p: Page) {
  await isolate(p);
  await login(p);
  await button(p, "Neuer Chat").click();
  await expect(composer(p)).toBeEditable();
  const old = p.locator(".composer .filetag .icon");
  for (const tag of (await old.all()).reverse()) await tag.click();
}
async function upload(p: Page, ...names: string[]) {
  const input = p.locator('input[type="file"][multiple]').first();
  for (const name of names) {
    await input.setInputFiles(
      resolve(import.meta.dirname, "../fixtures", name),
    );
    if (name === "Daten.csv") await button(p, "Importieren").click();
    await attachedInChat(p, name);
    await expect(composer(p)).toBeEditable();
  }
  for (const name of names) {
    if (!(await composer(p).isVisible()))
      await p
        .locator(".switch")
        .getByRole("button", { name: "Chat", exact: true })
        .click();
    await attachment(p, name).click();
    await expect(p.locator(".docHead:visible")).toContainText(name);
  }
}
const tab = (p: Page, name: string) =>
  p.locator(".docTabs [aria-pressed]").filter({ hasText: name });
const cell = (p: Page, at: string) =>
  p.locator('.workGrid:visible [data-cell="' + at + '"]');
const file = attachment;
const split = (p: Page) => p.getByRole("separator", { name: "Aufteilung" });
const pane = (p: Page) => p.locator(".docPane");
async function image(target: Locator) {
  await expect
    .poll(() => target.evaluate((img: HTMLImageElement) => img.naturalWidth), {
      timeout: 30000,
    })
    .toBeGreaterThan(50);
}
async function fits(p: Page) {
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
}
async function send(p: Page, text: string) {
  await composer(p).fill(text);
  await composer(p).press("Enter");
}
test("Mehrfachupload lässt den Chat und später die geöffnete Arbeitskopie unverändert", async ({
  page: p,
}) => {
  await open(p);
  const chooser = p.locator('.chat input[type="file"][multiple]').first();
  const sample = (name: string) =>
    resolve(import.meta.dirname, "../fixtures", name);
  await composer(p).fill("Entwurf vor dem Upload");
  await chooser.setInputFiles(["Kosten.xlsx", "Hinweis.txt"].map(sample));
  await attachedInChat(p, "Kosten.xlsx");
  await attachedInChat(p, "Hinweis.txt");
  await expect(composer(p)).toHaveValue("Entwurf vor dem Upload");
  await attachment(p, "Kosten.xlsx").press("Enter");
  await expect(cell(p, "D5")).toContainText("3.300");
  await cell(p, "B3").press("F2");
  await p.getByLabel("Zellwert", { exact: true }).fill("5");
  await p.getByLabel("Zellwert", { exact: true }).press("Enter");
  await expect(cell(p, "D5")).toContainText("3.450");
  await chooser.setInputFiles(sample("Beleg.png"));
  await expect(attachment(p, "Beleg.png")).toBeVisible();
  await expect(p.locator(".docHead:visible")).toContainText("Kosten.xlsx");
  await expect(cell(p, "D5")).toContainText("3.450");
  await expect(p.locator(".docTabs [aria-pressed]")).toHaveCount(0);
  await attachment(p, "Hinweis.txt").click();
  await expect(p.locator(".docHead:visible")).toContainText("Hinweis.txt");
  await expect(tab(p, "Beleg.png")).toHaveCount(0);
  await tab(p, "Kosten.xlsx").click();
  await expect(cell(p, "D5")).toContainText("3.450");
  await composer(p).fill("");
});

test("Drei Dateireiter, Auswahl und Arbeitskopie bleiben beim Umschalten erhalten", async ({
  page: p,
}) => {
  await open(p);
  await upload(p, "Kosten.xlsx", "Hinweis.txt", "Daten.csv");
  const grid = tab(p, "Kosten.xlsx"),
    text = tab(p, "Hinweis.txt");
  const order = async () =>
    p.locator(".docTabs [aria-pressed] .ellipsis").allTextContents();
  const names = ["Kosten.xlsx", "Hinweis.txt", "Daten.csv"];
  expect(await order()).toEqual(names);
  await grid.click();
  await expect(cell(p, "D5")).toContainText("3.300");
  await p.getByRole("button", { name: "Zoom 100 %", exact: true }).click();
  await p.getByRole("menuitem", { name: "Vergrößern" }).click();
  await cell(p, "B3").press("F2");
  await p.getByLabel("Zellwert", { exact: true }).fill("5");
  await p.getByLabel("Zellwert", { exact: true }).press("Enter");
  await expect(cell(p, "D5")).toContainText("3.450");
  const range = p.getByRole("textbox", { name: "Zelladresse", exact: true });
  await range.fill("B3:C3");
  await range.press("Enter");
  await expect(cell(p, "B3")).toBeFocused();
  await grid.press("ArrowRight");
  await expect(text).toBeFocused();
  await expect(text).toHaveAttribute("aria-pressed", "true");
  await text.press("End");
  await expect(tab(p, "Daten.csv")).toBeFocused();
  await tab(p, "Daten.csv").press("Home");
  await expect(grid).toBeFocused();
  expect(await order()).toEqual(names);
  await expect(
    p.getByRole("button", { name: "Zoom 110 %", exact: true }),
  ).toBeVisible();
  await expect(range).toHaveValue("B3:C3");
  await expect(cell(p, "D5")).toContainText("3.450");
  await text.press("Delete");
  await expect(grid).toBeFocused();
  expect(await order()).toEqual(["Kosten.xlsx", "Daten.csv"]);
  await button(p, "Verwerfen").click();
  await expect(cell(p, "D5")).toContainText("3.300");
  await fits(p);
  await audit(p, "Reiter und Zwischenstände");
  await button(p, "Vollbild").click();
  await expect(p.locator(".chatPane")).toBeHidden();
  await cell(p, "D5").click();
  await button(p, "Im Chat fragen").click();
  await expect(composer(p)).toBeFocused();
  await expect(file(p, "Kosten.xlsx")).toContainText("Planung!D5 · v1");
  await expect(cell(p, "D5")).toHaveAttribute("aria-selected", "true");
});

test("Aufteilung per Maus und Tastatur, automatischer Reset und Gerätepräferenz", async ({
  page: p,
}) => {
  await open(p);
  await upload(p, "Hinweis.txt");
  const bar = split(p);
  await expect(bar).toHaveAttribute("aria-valuenow", "55");
  await bar.press("ArrowRight");
  await expect(bar).toHaveAttribute("aria-valuenow", "53");
  await bar.press("Shift+ArrowLeft");
  await expect(bar).toHaveAttribute("aria-valuenow", "63");
  const bounds = (await bar.boundingBox())!;
  await p.mouse.move(bounds.x + 3, bounds.y + 75);
  await p.mouse.down();
  await p.mouse.move(bounds.x + 155, bounds.y + 75, { steps: 6 });
  await p.mouse.up();
  const moved = Number(await bar.getAttribute("aria-valuenow"));
  expect(moved).toBeLessThan(58);
  await p.setViewportSize({ width: 1920, height: 1080 });
  await expect(bar).toHaveAttribute("aria-valuenow", String(moved));
  await bar.dblclick();
  await expect(bar).toHaveAttribute("aria-valuenow", "55");
  await p.setViewportSize({ width: 2560, height: 1440 });
  // The navigation rail scales with the viewport. Check the actual reading
  // width and the announced share of the remaining workspace.
  await expect
    .poll(() => p.locator(".chatPane").evaluate((el) => el.clientWidth))
    .toBeLessThan(820);
  const chat = (await p.locator(".chatPane").boundingBox())!;
  expect(chat.width).toBeGreaterThanOrEqual(740);
  const available = (await p.locator(".split").boundingBox())!.width;
  const automatic = Math.round(
    (100 * (await pane(p).boundingBox())!.width) / available,
  );
  expect(automatic).toBeGreaterThan(55);
  await expect(bar).toHaveAttribute("aria-valuenow", String(automatic));
  const adjusted = String(automatic - 2);
  await bar.press("ArrowRight");
  await expect(bar).toHaveAttribute("aria-valuenow", adjusted);
  await send(p, "Welche Datei ist das?");
  await expect(p.locator(".reply .prose")).toContainText("eingegangen");
  await p.reload();
  await expect(composer(p)).toBeEditable();
  await p.locator(".question .fileTagOpen").click();
  await expect(bar).toHaveAttribute("aria-valuenow", adjusted);
  await bar.press("Home");
  await p.setViewportSize({ width: 1366, height: 768 });
  await expect(bar).toHaveAttribute("aria-valuenow", "55");
  await fits(p);
  for (const width of [1280, 1000]) {
    await p.setViewportSize({ width, height: 800 });
    await expect(button(p, "Navigation öffnen")).toBeVisible();
    await expect(bar).toBeVisible();
    await button(p, "Navigation öffnen").press("Enter");
    await expect(button(p, "Navigation schließen")).toBeVisible();
    await expect(p.locator(".sidebar .wordmark")).toBeVisible();
    await expect(p.locator(".switch")).toHaveCount(width < 1160 ? 1 : 0);
    await expect(pane(p)).toBeVisible();
    await fits(p);
    await button(p, "Navigation schließen").press("Enter");
    await expect(bar).toBeVisible();
  }
  for (const width of [959, 821, 768, 360]) {
    await p.setViewportSize({ width, height: 800 });
    await expect(bar).toHaveCount(0);
    await expect(p.locator(".switch")).toBeVisible();
    await expect(pane(p)).toBeVisible();
    await fits(p);
  }
});
test("Dateikarten zeigen das echte Bild und die erste Office-Seite der übermittelten Version", async ({
  page: p,
}) => {
  await open(p);
  await upload(p, "Kosten.xlsx");
  await image(file(p, "Kosten.xlsx").locator("img"));
  await send(p, "Welche Zahl steht in der Tabelle?");
  const tag = p.locator(".question .filetag");
  await expect(tag).toContainText("XLSX · v1");
  await image(tag.locator("img"));
  await cell(p, "C3").press("F2");
  await p.getByLabel("Zellwert", { exact: true }).fill("165");
  await p.getByLabel("Zellwert", { exact: true }).press("Enter");
  await expect(cell(p, "D5")).toContainText("3.360");
  await button(p, "Speichern").click();
  await button(p, "Version speichern").click();
  await expect(p.locator(".docHead")).toContainText("v2");
  await expect(tag).toContainText("XLSX · v1 · Frühere Version");
  await expect(tag.locator("img")).toHaveAttribute("src", /preview\?rev=1&/);
  const download = p.waitForEvent("download");
  await tag.getByRole("button", { name: /Herunterladen/ }).click();
  expect(
    readFileSync(await (await download).path()).equals(
      readFileSync(resolve(import.meta.dirname, "../fixtures/Kosten.xlsx")),
    ),
  ).toBe(true);
  await button(p, "Datei schließen").click();
  const openTag = tag.locator(".fileTagOpen");
  await openTag.press("Enter");
  await expect(cell(p, "D5")).toContainText("3.300");
  await expect(p.locator(".docInstance:visible")).toBeFocused();
  await expect(p.locator(".docHead")).toContainText("v1 · Historisch");
  await button(p, "Datei schließen").press("Enter");
  await expect(openTag).toBeFocused();
  await upload(p, "Beleg.png");
  await image(file(p, "Beleg.png").locator("img"));
  await audit(p, "Dateianhang mit Vorschau");
});

test("Generierte Datei · Miniatur, Original und erneutes Öffnen ohne Folgeauftrag", async ({
  page: p,
}) => {
  await open(p);
  const requests: string[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) requests.push(r.url());
  });
  await send(p, "Erstelle eine Datei als xlsx");
  const card = p.locator(".generatedFile");
  await expect(cell(p, "B2")).toHaveText("12");
  await image(card.locator(".fileThumb img"));
  await expect(card).toContainText("XLSX · v1");
  await button(p, "Datei schließen").click();
  await image(card.locator(".generatedPage img"));
  const link = card.locator(".generatedOpen");
  await link.press("Enter");
  await expect(cell(p, "B3")).toHaveText("7");
  await card.locator(".fileLink").click();
  await expect(p.locator(".docInstance:visible")).toBeFocused();
  await button(p, "Datei schließen").press("Enter");
  await expect(card.locator(".generatedPage")).toBeFocused();
  expect(requests).toHaveLength(1);
});

test("Dateiaktionen bleiben intern, kehren zum Menü zurück und erzeugen nur auf Wunsch einen Zweig", async ({
  page: p,
}) => {
  await open(p);
  const feedback: unknown[] = [],
    sends: Record<string, unknown>[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/feedback")) feedback.push(r.postDataJSON());
    if (r.url().endsWith("/api/send")) sends.push(r.postDataJSON());
  });
  await send(p, "Erstelle eine Datei als xlsx");
  const reply = p.locator(".reply"),
    tools = reply.locator(".msgActions");
  const ctl = (name: string) =>
    tools.getByRole("button", { name, exact: true });
  const file = reply.locator(".generatedFile");
  await expect(cell(p, "B2")).toHaveText("12");
  const original = await file.getAttribute("data-file-ref");
  await expect(ctl("Kopieren")).toHaveCount(0);
  await expect(ctl("Vorlesen")).toHaveCount(0);
  await ctl("Hilfreich").press("Enter");
  await expect(ctl("Hilfreich")).toHaveAttribute("aria-pressed", "true");
  await ctl("Nicht hilfreich").press("Space");
  await expect(ctl("Nicht hilfreich")).toHaveAttribute("aria-pressed", "true");
  await expect(ctl("Hilfreich")).toHaveAttribute("aria-pressed", "false");
  await ctl("Nicht hilfreich").press("Enter");
  await expect(ctl("Nicht hilfreich")).toHaveAttribute("aria-pressed", "false");
  expect(feedback).toEqual([{ value: 1 }, { value: -1 }, { value: 0 }]);
  await ctl("Mehr").press("Enter");
  await expect(
    p.getByRole("menuitem", { name: /Als Markdown|Als Dokument/ }),
  ).toHaveCount(0);
  await expect(
    p.getByRole("menuitem", { name: "Hier fortsetzen" }),
  ).toBeVisible();
  await p.getByRole("menuitem", { name: "Verwendeter Kontext" }).press("Enter");
  const details = p.getByRole("dialog", { name: "Verwendeter Kontext" });
  await expect(details).toContainText("Werkstatt");
  await expect(details).not.toContainText("| Artikel");
  await audit(p, "Dateikontext");
  await p.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(ctl("Mehr")).toBeFocused();
  expect(sends).toHaveLength(1);
  await ctl("Erneut erzeugen").press("Enter");
  await expect(ctl("Vorheriger Zweig")).toBeEnabled();
  await expect(ctl("Hilfreich")).toBeVisible();
  await expect(file).not.toHaveAttribute("data-file-ref", original!);
  await ctl("Vorheriger Zweig").press("Enter");
  await expect(file).toHaveAttribute("data-file-ref", original!);
  await expect(ctl("Nächster Zweig")).toBeEnabled();
  expect(sends).toHaveLength(2);
  expect(sends[1].regenerate).toBeTruthy();
  expect(sends[1].text).toBe("Erstelle eine Datei als xlsx");
});

test("Bei ausgefallenem Vorschaudienst bleibt die Antwort verwendbar", async ({
  page: p,
}) => {
  await p.route("**/api/boot", async (route) => {
    const response = await route.fetch(),
      data = await response.json();
    if (data.user) data.user.prefs.autoOpen = false;
    await route.fulfill({ response, json: data });
  });
  await p.route("**/api/files/*/preview?*", (r) => r.fulfill({ status: 503 }));
  await open(p);
  await send(p, "Erstelle eine Datei als xlsx");
  const card = p.locator(".generatedFile");
  await expect(card.locator(".generatedExcerpt")).toContainText("Papier");
  await expect(pane(p)).toHaveCount(0);
  await p.route("**/api/files/*/view?*", (r) =>
    r.fulfill({ status: 503, json: { detail: "Viewer-Testfehler" } }),
  );
  await card.locator(".generatedOpen").click();
  await expect(pane(p)).toContainText("Viewer-Testfehler");
  await send(p, "Ganz andere Frage");
  await expect(p.locator(".reply .prose").last()).toContainText("eingegangen");
  await pane(p).getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(card.locator(".generatedOpen")).toBeEnabled();
});

test("Entzogene Freigabe sperrt Dateiname, Miniatur und Download auf der Karte", async ({
  page: p,
}) => {
  await open(p);
  let blocked = false;
  await p.route("**/api/files/*/access?*", (r) =>
    blocked ? r.fulfill({ status: 403 }) : r.continue(),
  );
  await upload(p, "Kosten.xlsx");
  await image(file(p, "Kosten.xlsx").locator("img"));
  await button(p, "Datei schließen").click();
  blocked = true;
  await send(p, "Hast du eine Datei erhalten?");
  const tag = p.locator(".question .filetag");
  await expect(tag).toContainText("Datei nicht verfügbar");
  await expect(tag).not.toContainText("Kosten.xlsx");
  await expect(tag.locator("img,button")).toHaveCount(0);
  blocked = false;
  await p.reload();
  await expect(tag).toContainText("Kosten.xlsx");
  await image(tag.locator("img"));
  await expect(tag.locator(".fileTagDownload")).toBeEnabled();
});

test("Bei Verweigerung der erzeugten Datei verschwindet auch die Zusammenfassung", async ({
  page: p,
}) => {
  await p.route("**/api/boot", async (route) => {
    const response = await route.fetch(),
      data = await response.json();
    if (data.user) data.user.prefs.autoOpen = false;
    await route.fulfill({ response, json: data });
  });
  await p.route("**/api/files/*/preview?*", (r) => r.fulfill({ status: 403 }));
  await p.route("**/api/files/*/view?*", (r) =>
    r.fulfill({ status: 403, json: { detail: "Gesperrt" } }),
  );
  await open(p);
  await send(p, "Erstelle eine Datei als xlsx");
  await expect(p.locator(".reply .generatedUnavailable")).toContainText(
    "Datei nicht verfügbar",
  );
  await expect(
    p.locator(".reply .generatedSummary, .reply .generatedFile"),
  ).toHaveCount(0);
  await expect(p.locator(".reply")).not.toContainText("Einkauf");
  await expect(p.locator(".reply")).not.toContainText("Papier");
  await expect(p.locator(".reply .msgActions button")).toHaveCount(0);
  await expect(composer(p)).toBeEditable();
});

test("Die Leseposition bleibt bei Verkleinerung, Vollbild und Bibliothekswechsel erhalten", async ({
  page: p,
}) => {
  await open(p);
  await expect(p.locator(".modelChoose")).toHaveAccessibleName(
    /Werkstatt.*Lokal.*127\.0\.0\.1/,
  );
  await send(p, "Langer Lesetest");
  await expect(p.locator(".prose")).toContainText("Ende des Lesetests.");
  await button(p, "Abschnitte").click();
  await p.getByRole("menuitem", { name: /Abschnitt 19/ }).press("Enter");
  const heading = p.getByRole("heading", { name: "Abschnitt 19" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  const mark = p.getByText("Absatz 28", { exact: true });
  await mark.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const offset = () =>
    mark.evaluate((el) =>
      Math.round(
        el.getBoundingClientRect().top -
          el.closest(".messages")!.getBoundingClientRect().top,
      ),
    );
  await expect(button(p, "Zur neuesten Antwort")).toBeVisible();
  const start = await offset();
  await upload(p, "Hinweis.txt");
  await expect
    .poll(async () => Math.abs((await offset()) - start))
    .toBeLessThan(31);
  await split(p).press("Shift+ArrowLeft");
  await expect
    .poll(async () => Math.abs((await offset()) - start))
    .toBeLessThan(31);
  await button(p, "Vollbild").click();
  await expect(p.locator(".chatPane")).toBeHidden();
  await p.keyboard.press("Escape");
  await expect
    .poll(async () => Math.abs((await offset()) - start))
    .toBeLessThan(31);
  await button(p, "Bibliothek").click();
  await button(p, "Chat").first().click();
  await expect(button(p, "Zur neuesten Antwort")).toBeVisible();
  await expect
    .poll(async () => Math.abs((await offset()) - start))
    .toBeLessThan(31);
  await button(p, "Datei schließen").click();
  await expect
    .poll(async () => Math.abs((await offset()) - start))
    .toBeLessThan(31);
  await button(p, "Zur neuesten Antwort").click();
  await expect(button(p, "Zur neuesten Antwort")).toHaveCount(0);
});
for (const width of [360, 768]) {
  test(
    "WebKit mit Touch · Datei und Chat bei " + width + " Pixeln",
    async ({ baseURL }) => {
      const browser = await webkit.launch();
      try {
        const p = await browser.newPage({
          baseURL,
          viewport: { width, height: width === 360 ? 800 : 1024 },
          locale: "de-DE",
          permissions: [],
          isMobile: true,
          hasTouch: true,
          reducedMotion: "reduce",
        });
        await isolate(p);
        await login(p);
        await button(p, "Navigation öffnen").tap();
        await button(p, "Neuer Chat").tap();
        await expect(composer(p)).toBeEditable();
        const old = p.locator(".composer .filetag .icon");
        for (const tag of (await old.all()).reverse()) await tag.tap();
        await upload(p, "Kosten.xlsx", "Hinweis.txt");
        await tab(p, "Kosten.xlsx").tap();
        await cell(p, "C3").tap();
        await button(p, "Im Chat fragen").tap();
        await expect(file(p, "Kosten.xlsx")).toContainText("Planung!C3 · v1");
        await expect(pane(p)).toBeHidden();
        await fits(p);
        await p.locator(".switch").getByRole("button", { name: "Datei" }).tap();
        await expect(cell(p, "C3")).toHaveAttribute("aria-selected", "true");
        await fits(p);
        await button(p, "Datei schließen").tap();
        await expect(p.locator(".docHead:visible")).toContainText("Hinweis");
        await button(p, "Datei schließen").tap();
        await expect(pane(p)).toHaveCount(0);
        await expect(composer(p)).toBeVisible();
      } finally {
        await browser.close();
      }
    },
  );
}

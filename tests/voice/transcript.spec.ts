import { test, expect, type Page } from "@playwright/test";
import { audit } from "../accessibility/support";
import {
  burst,
  button,
  details,
  question,
  real,
  realPhrase,
  setup,
  start,
  status,
} from "./session";

const headers = { "X-Chatbob": "1" };
const spoken = "Prüfe jeden Freitag um neun Uhr die markierte Zelle.";
const draft = (p: Page) =>
  p.getByRole("textbox", { name: "Erkannten Text prüfen" });
const trigger = (p: Page) => (real ? realPhrase(p, spoken) : burst(p));
const confirm = (p: Page) => button(p, "Text bestätigen");

async function prepare(page: Page, name = "mara", voiceReview = true) {
  await setup(page, false, async (p) => {
    await p.goto("/");
    await p.locator("input[name=email]").fill(name + "@example.test");
    await p.locator("input[name=password]").fill("Test only! local 390");
    await button(p, "Anmelden").click();
    await expect(question(p)).toBeVisible();
  });
  const updated = await page.request.patch("/api/profile", {
    headers,
    data: { voiceReview },
  });
  expect(updated.ok()).toBe(true);
  await page.reload();
  await expect(question(page)).toBeVisible();
  if (!real)
    await page.route("**/api/voice/stt", (r) =>
      r.fulfill({ json: { text: "Öffne den Entwurf Beispiel." } }),
    );
}

async function sample(page: Page) {
  await button(page, "Dokument erstellen").click();
  await page.getByRole("dialog").locator("select").selectOption("xlsx");
  await page.getByText("Beispiel „Kosten.xlsx“", { exact: false }).click();
  await button(page, "Erstellen und öffnen").click();
  await expect(page.locator(".workGrid:visible")).toBeVisible();
}

test.afterEach(async ({ page }) => {
  const updated = await page.request.patch("/api/profile", {
    headers,
    data: { reset: ["voiceReview"] },
  });
  expect(updated.ok()).toBe(true);
});

test("Sprachtext · erst nach Korrektur senden, erneut sprechen und auflegen", async ({
  page,
}, info) => {
  await prepare(page);
  await page.setViewportSize({ width: 360, height: 800 });
  const sent: any[] = [];
  let recordings = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sent.push(r.postDataJSON());
    if (r.url().endsWith("/api/voice/stt")) recordings++;
  });
  await start(page);
  await trigger(page);
  await expect(status(page)).toHaveText("Aufnahme pausiert");
  expect((await details(page)).active).toBe(0);
  await expect(draft(page)).not.toHaveValue("");
  await expect(confirm(page)).toBeInViewport();
  await audit(page, "Transkript prüfen");
  await page.screenshot({ path: info.outputPath("voice-review-360.png") });
  if (!real) {
    await burst(page);
    await page.waitForTimeout(900);
  }
  expect(recordings).toBe(1);
  expect(sent).toEqual([]);
  await button(page, "Neu sprechen").click();
  await expect(status(page)).toHaveText("Höre zu");
  expect((await details(page)).active).toBe(1);
  await trigger(page);
  await expect(draft(page)).toBeVisible();
  await draft(page).fill("   ");
  await expect(confirm(page)).toBeDisabled();
  const corrected = "Wie hoch sind die Kosten für den Server?";
  await draft(page).fill(corrected);
  await draft(page).press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(draft(page)).toHaveValue(corrected + "\n");
  expect(sent).toEqual([]);
  await confirm(page).click();
  await expect(status(page)).toHaveText("Spreche");
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toBe(corrected);
  expect(JSON.stringify(sent)).not.toContain("Beispiel.");
  await button(page, "Unterbrechen").click();
  await expect(status(page)).toHaveText("Höre zu");
  await trigger(page);
  await expect(draft(page)).toBeVisible();
  await draft(page).fill("Lokaler Text bleibt ungesendet");
  await button(page, "Auflegen").click();
  await expect(draft(page)).toHaveCount(0);
  expect((await details(page)).active).toBe(0);
  expect(sent).toHaveLength(1);
  await page.reload();
  await expect(question(page)).toHaveValue("");
  await expect(page.locator("body")).not.toContainText(
    "Lokaler Text bleibt ungesendet",
  );
});

test("Sprachtext · Wechsel der markierten Zelle entwertet den unbestätigten Text", async ({
  page,
}, info) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sent.push(r.postData()!);
  });
  await prepare(page);
  await sample(page);
  const grid = page.locator(".workGrid:visible");
  const mark = async (key: string) =>
    grid.locator('[data-cell="' + key + '"]').click();
  await mark("C3");
  await start(page, "Sprachchat", "compact");
  await trigger(page);
  await expect(draft(page)).toBeVisible();
  await expect(page.locator(".transcriptReview")).toContainText("Planung!C3");
  expect((await details(page)).active).toBe(0);
  const prompt =
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.";
  await draft(page).fill(prompt);
  const target = page.locator(".transcriptTarget");
  await expect(target).toContainText("Planung!C3");
  await draft(page).fill("Erhöhe nur den Preis in D4 um 10 %.");
  await expect(target).toContainText("Planung!D4");
  await expect(target).not.toContainText("Planung!C3");
  await draft(page).fill("Erhöhe alle Preise um 10 %.");
  await expect(target).toContainText("Nicht auf eine Auswahl begrenzt");
  await draft(page).fill(
    "erhöhen nur den speicher preis um zehn prozent lassalle alle formeln stehen",
  );
  await expect(target).toContainText("Planung!C3");
  await draft(page).fill(prompt);
  await audit(page, "Sprachauftrag in der Mappe");
  await page.screenshot({ path: info.outputPath("voice-review-office.png") });
  await mark("B3");
  if (await confirm(page).isVisible()) await confirm(page).click();
  await expect(draft(page)).toHaveCount(0);
  expect(sent).toEqual([]);
  expect((await details(page)).active).toBe(0);
  await expect(grid.locator('[data-cell="D5"]')).toContainText("3.300");
  await mark("C3");
  await start(page, "Sprachchat", "compact");
  if (real) await realPhrase(page, prompt);
  else await burst(page);
  await expect(draft(page)).toBeVisible();
  await draft(page).fill(prompt);
  await confirm(page).click();
  await expect(button(page, "Annehmen")).toBeEnabled();
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0])).toMatchObject({
    text: prompt,
    edit: true,
    files: [{ rev: 1, anchor: "Planung!C3" }],
  });
  await expect(
    page.locator(".diff ins").filter({ hasText: "3360" }),
  ).toHaveCount(2);
  await expect(page.locator(".docHead:visible")).toContainText("v1");
  await page.screenshot({ path: info.outputPath("voice-price-draft.png") });
  await button(page, "Verwerfen").click();
  await expect(grid.locator('[data-cell="D5"]')).toContainText("3.300");
  await expect(page.locator(".docHead:visible")).toContainText("v1");
});

test("Sprachziel · eine breitere Änderung hält bei bewusster Auswahl auch ohne generelle Textprüfung an", async ({
  page,
}, info) => {
  await prepare(page, "klara", false);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sent.push(r.postData()!);
  });
  // Deliberately simulate a recognizer dropping the word 'nur'.
  await page.route("**/api/voice/stt", (r) =>
    r.fulfill({ json: { text: "Erhöhe alle Preise um zehn Prozent." } }),
  );
  await sample(page);
  await page.locator('.workGrid:visible [data-cell="C3"]').click();
  await start(page, "Sprachchat", "compact");
  await burst(page);
  const target = page.locator(".transcriptTarget");
  await expect(draft(page)).toBeVisible();
  await expect(target).toContainText("Nicht auf eine Auswahl begrenzt");
  await expect(target).not.toContainText("Planung!C3");
  await expect(status(page)).toHaveText("Aufnahme pausiert");
  expect((await details(page)).active).toBe(0);
  expect(sent).toEqual([]);
  await page.screenshot({ path: info.outputPath("voice-unbound.png") });
  await draft(page).fill(
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
  );
  await expect(target).toContainText("Planung!C3");
  await expect(target).not.toContainText("Nicht auf eine Auswahl begrenzt");
  expect(sent).toEqual([]);
  await confirm(page).click();
  await expect(button(page, "Annehmen")).toBeEnabled();
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0])).toMatchObject({
    edit: true,
    files: [{ rev: 1, anchor: "Planung!C3" }],
  });
  await button(page, "Verwerfen").click();
  await expect(
    page.locator('.workGrid:visible [data-cell="D5"]'),
  ).toContainText("3.300");
});

test("Sprachtext · erst den Schwellenwert korrigieren, dann den Excel-Entwurf prüfen und speichern", async ({
  page,
}, info) => {
  await prepare(page, "emil");
  await sample(page);
  const address = page.getByLabel("Zelladresse", { exact: true });
  await address.fill("D2:D4");
  await address.press("Enter");
  await start(page, "Sprachchat", "compact");
  const sends: string[] = [],
    commits: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sends.push(r.postData()!);
    if (r.url().endsWith("/commit")) commits.push(r.postData()!);
  });
  if (real)
    await realPhrase(page, "Markiere Werte über sechshundert Euro grün.");
  else await burst(page);
  await expect(draft(page)).toBeVisible();
  const corrected =
    "Hebe im markierten Bereich Werte über 625,50 € grün hervor.";
  await draft(page).fill(corrected);
  await expect(page.locator(".transcriptReview")).toContainText(
    "Planung!D2:D4",
  );
  await page.screenshot({ path: info.outputPath("voice-rule-confirm.png") });
  expect(sends).toHaveLength(0);
  await confirm(page).click();
  const accept = button(page, "Annehmen");
  await expect(accept).toBeEnabled();
  expect(sends).toHaveLength(1);
  const command = JSON.parse(sends[0]);
  expect(command).toMatchObject({
    text: corrected,
    edit: true,
    files: [{ rev: 1, anchor: "Planung!D2:D4" }],
  });
  await expect(status(page)).toHaveText("Warte auf Freigabe");
  expect((await details(page)).active).toBe(0);
  const versions = async () => {
    const r = await page.request.get(
      "/api/files/" + command.files[0].id + "/versions",
      { headers },
    );
    expect(r.ok()).toBe(true);
    return (await r.json()).map((x: { rev: number }) => x.rev);
  };
  await page.screenshot({ path: info.outputPath("voice-rule-review.png") });
  await accept.click();
  await expect(page.getByRole("dialog")).toContainText("> 625,5 · Grün");
  expect(commits).toHaveLength(0);
  expect(await versions()).toEqual([1]);
  await button(page, "Version speichern").click();
  await expect(page.locator(".docHead:visible")).toContainText("v2");
  expect(commits).toHaveLength(1);
  expect(JSON.parse(commits[0])).toMatchObject({
    base: 1,
    decision: true,
    changes: [
      {
        op: "conditional",
        target: "Planung!D2:D4",
        comparison: ">",
        value: "625.5",
        tone: "green",
      },
    ],
  });
  expect(await versions()).toEqual([2, 1]);
  const cell = (address: string) =>
    page.locator('.workGrid:visible [data-cell="' + address + '"]');
  await expect(cell("D2")).toHaveAttribute("data-conditional");
  await expect(cell("D3")).not.toHaveAttribute("data-conditional");
  await expect(cell("D5")).toContainText("3.300");
  expect(sends).toHaveLength(1);
});

import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";

function click(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true }).click();
}
async function projects(p: Page) {
  if (p.viewportSize()!.width < 600) await click(p, "Navigation öffnen");
  await click(p, "Projekte");
  await p
    .locator(".dataList .entry")
    .getByRole("button", { name: /Expedition/ })
    .click();
}
async function enter(p: Page, user: string, name = "Basislager") {
  await login(p, user);
  await projects(p);
  await p
    .locator(".dataList")
    .getByRole("button", { name, exact: true })
    .click();
  await expect(p.locator(".teamHead")).toContainText(name);
}
const input = (p: Page) => p.getByLabel("Nachricht an die Gruppe");
const feed = (p: Page) => p.getByRole("log", { name: "Gruppenverlauf" });
async function send(p: Page, value: string) {
  await input(p).fill(value);
  await click(p, "Beitrag senden");
  await expect(feed(p)).toContainText(value);
}

test("Gruppenbeiträge, Antworten, Suche und explizite KI mit Freigabe", async ({
  page,
  browser,
  baseURL,
}) => {
  const modelCalls: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(?:send|plan)$/.test(r.url()))
      modelCalls.push(new URL(r.url()).pathname);
  });
  await login(page, "Lena");
  await projects(page);
  await click(page, "Gruppenchat starten");
  await page.getByLabel("Name des Gruppenchats").fill("Aufstieg");
  await click(page, "Gruppenchat erstellen");
  await expect(page.locator(".teamHead")).toContainText("Aufstieg");
  await send(page, "Höhenprofil am Dienstag");
  const other = await browser.newPage({ baseURL });
  try {
    await enter(other, "Mira", "Aufstieg");
    await expect(feed(other)).toContainText("Höhenprofil am Dienstag");
    await click(other, "Auf Beitrag antworten");
    await send(other, "Mittwoch passt besser");
    await expect(feed(page)).toContainText("Mittwoch passt besser");
    await expect(feed(page).locator(".teamQuote")).toContainText("Höhenprofil");
    expect(modelCalls).toEqual([]);
    await click(page, "@KI");
    await expect(input(page)).toHaveValue("@KI ");
    await input(page).fill("@KI Fasse den Vorschlag zusammen");
    await click(page, "Modellanfrage prüfen");
    await expect(page.locator(".transfer")).toContainText("Kompakt");
    expect(modelCalls).toEqual(["/api/plan"]);
    await click(page, "Abbrechen");
    await expect(input(page)).toHaveValue("@KI Fasse den Vorschlag zusammen");
    await click(page, "Modellanfrage prüfen");
    await expect(page.locator(".transfer")).toBeVisible();
    await send(other, "Wir treffen uns am Gipfel.");
    await expect(page.locator(".transfer")).toHaveCount(0);
    await expect(input(page)).toHaveValue("@KI Fasse den Vorschlag zusammen");
    expect(modelCalls).toEqual(["/api/plan", "/api/plan"]);
    await click(page, "Modellanfrage prüfen");
    await page
      .locator(".transfer")
      .getByRole("button", { name: "Senden" })
      .click();
    await expect(feed(page)).toContainText("Gruppenantwort ist fertig.");
    await expect(feed(other)).toContainText("Gruppenantwort ist fertig.");
    expect(modelCalls).toEqual([
      "/api/plan",
      "/api/plan",
      "/api/plan",
      "/api/send",
    ]);
    await page.screenshot({ path: ".local/team-browser/desktop.png" });
    await page.keyboard.press("Control+k");
    await page.locator(".searchLine input").fill("Höhenprofil");
    await page
      .locator(".searchResult")
      .filter({ hasText: "Höhenprofil" })
      .first()
      .click();
    await expect(feed(page).locator(".marked")).toContainText(
      "Höhenprofil am Dienstag",
    );
  } finally {
    await other.close();
  }
});
test("Parallele Projektnotiz vergleicht Entwürfe und behält ältere Fassungen", async ({
  page,
  browser,
  baseURL,
}) => {
  const other = await browser.newPage({ baseURL });
  try {
    await enter(page, "Lena");
    await enter(other, "Mira");
    for (const p of [page, other])
      await p
        .locator(".teamHead")
        .getByRole("button", { name: "Projektnotiz" })
        .click();
    await page.getByLabel("Meine Fassung").fill("Start um acht");
    await other.getByLabel("Meine Fassung").fill("Start um neun");
    await click(page, "Version speichern");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(other.getByRole("dialog")).toContainText(
      "Inzwischen gespeichert",
    );
    await expect(other.getByLabel("Meine Fassung")).toHaveValue(
      "Start um neun",
    );
    await expect(other.getByRole("dialog")).toContainText("Start um acht");
    await click(other, "Meine Fassung weiterbearbeiten");
    await click(other, "Version speichern");
    await expect(other.getByRole("dialog")).toHaveCount(0);
    await other
      .locator(".teamHead")
      .getByRole("button", { name: "Projektnotiz" })
      .click();
    await expect(other.getByLabel("Meine Fassung")).toHaveValue(
      "Start um neun",
    );
    await click(other, "Ältere Fassung");
    await expect(other.getByRole("dialog")).toContainText("Start um acht");
  } finally {
    await other.close();
  }
});
test("Mobile Leseansicht und Präsenz nur im sichtbaren Raum", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await enter(page, "Ben");
  await expect(feed(page)).toContainText("Orientierung im Basislager");
  await expect(input(page)).toHaveCount(0);
  await expect(page.locator(".teamRead")).toContainText("mitlesen");
  await page.screenshot({ path: ".local/team-browser/mobile.png" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  const roomId = await page.evaluate(() => location.hash.split("/")[1]);
  const present = async () => {
    const r = await page.request.get("./api/team/" + roomId, {
      headers: { "X-Chatbob": "1" },
    });
    const data = await r.json();
    return data.participants.find((x: { name: string }) => x.name === "Ben")
      .online;
  };
  await expect.poll(present).toBe(true);
  await click(page, "Teilnehmende");
  await expect(page.getByRole("dialog")).toContainText("Mira");
  await click(page, "Schließen");
  await click(page, "Navigation öffnen");
  await click(page, "Projekte");
  await expect.poll(present).toBe(false);
});

test("Projektfreigabe erlaubt Beiträge und stoppt den Zugriff nach Widerruf", async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page, "Lena");
  await projects(page);
  const permissions = async () => {
    await page
      .locator(".dataList .entry")
      .getByRole("button", { name: "Mehr", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
  };
  await permissions();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Empfänger").selectOption({ label: "Konto · Rita" });
  await dialog.getByLabel("Berechtigung").selectOption("comment");
  await dialog.getByText("Inhalt und Auswirkungen geprüft").click();
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const other = await browser.newPage({ baseURL });
  try {
    await enter(other, "Rita");
    await send(other, "Beitrag aus dem Tal");
    await expect(other.getByRole("button", { name: "@KI" })).toHaveCount(0);
    await permissions();
    await dialog
      .locator(".entry")
      .filter({ hasText: "Rita" })
      .getByRole("button", { name: "Widerrufen" })
      .click();
    await expect(feed(other)).toHaveCount(0);
    await expect(other.locator(".chatPane")).toContainText("nicht verfügbar");
  } finally {
    await other.close();
  }
});

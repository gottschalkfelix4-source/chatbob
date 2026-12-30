import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { login } from "../ui/support";
import { addChatFiles, attachment, attachedInChat } from "../chatAttachment";
import { audit, isolate } from "../accessibility/support";
import { setup, start, status, burst, details, button } from "../voice/session";

const gate = "http://127.0.0.1:18462/";
const headers = { "X-Chatbob": "1" };
const get = (p: Page, url: string) =>
  p.request.get("./api/" + url, { headers });
const json = async (p: Page, url: string) => {
  const response = await get(p, url);
  expect(response.ok(), url + " " + response.status()).toBe(true);
  return response.json();
};
async function upload(p: Page, name: string) {
  const response = p.waitForResponse(
    (r) => r.url().endsWith("/api/files") && r.request().method() === "POST",
  );
  await addChatFiles(p, resolve(import.meta.dirname, "../fixtures", name));
  const packet = JSON.parse(
    (await (await response).text()).trim().split("\n").at(-1)!,
  );
  expect(packet.phase).toBe("ready");
  await attachedInChat(p, name);
  const id = packet.file.id;
  expect(id).toBeTruthy();
  return "files/" + id;
}

async function turn(p: Page) {
  const send = p.waitForRequest("**/api/send");
  await burst(p);
  return (await send).postDataJSON();
}
async function heard(p: Page, number: number) {
  await expect
    .poll(async () => (await details(p)).plays)
    .toBeGreaterThanOrEqual(number);
  await expect(status(p)).toHaveText("Höre zu");
}

test("§01 · Vom Gespräch über die Excel-Korrektur zum einmaligen Werktagstermin", async ({
  page: p,
  browser,
  baseURL,
  request,
}) => {
  const other = await browser.newPage({
    baseURL,
    permissions: [],
    locale: "de-DE",
  });
  await isolate(other);
  await setup(p);
  await login(other, "Lena");
  await p.locator(".modelChoose").click();
  await button(p, "Alle Modelle & Vergleich").click();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: /Büromodell/ })
    .first()
    .click();
  await expect(p.locator(".modelChoose")).toContainText("Büromodell");
  const privateFile = await upload(other, "Hinweis.txt");
  await attachment(other, "Hinweis.txt").click();
  await expect(other.locator(".docHead:visible")).toContainText("Hinweis.txt");
  const file = await upload(p, "Kosten.xlsx");
  const id = file.slice(6);
  const versions = async () =>
    (await json(p, file + "/versions")).map((v: { rev: number }) => v.rev);
  const cell = (key: string) =>
    p.locator('.workGrid:visible [data-cell="' + key + '"]');
  const head = p.locator(".docHead:visible");
  const original = await (await get(p, file + "/download?rev=1")).body();
  expect(
    original.equals(
      readFileSync(resolve(import.meta.dirname, "../fixtures/Kosten.xlsx")),
    ),
  ).toBe(true);
  expect([403, 404]).toContain((await get(other, file + "/view")).status());
  expect([403, 404]).toContain((await get(p, privateFile + "/view")).status());
  await attachment(p, "Kosten.xlsx").click();
  await expect(cell("D5")).toContainText("3.300");
  await start(p, "Sprachchat", "compact");
  const first = await turn(p);
  expect(first.files).toMatchObject([{ id, rev: 1 }]);
  expect(first.models).toHaveLength(1);
  await expect(p.locator(".reply .prose").last()).toContainText("3.300 Euro");
  await heard(p, 1);

  const range = p.getByLabel("Zelladresse");
  await range.fill("B3:C3");
  await range.press("Enter");
  await expect(cell("B3")).toBeFocused();
  await expect(p.locator(".docFoot")).toContainText("Planung!B3:C3");
  const edit = await turn(p);
  expect(edit).toMatchObject({
    models: first.models,
    edit: true,
    files: [{ id, rev: 1, anchor: "Planung!B3:C3" }],
  });
  const live = p.locator(".liveOfficeGrid");
  await expect(
    live.locator('[data-cell="C3"][data-changed="true"]'),
  ).toContainText("165");
  await expect(live.locator('[data-cell="D5"]')).toContainText(/3\.?360/);
  expect(await versions()).toEqual([1]);
  expect((await request.get(gate + "finish")).ok()).toBe(true);
  await expect(status(p)).toHaveText("Warte auf Freigabe");
  await expect.poll(async () => (await details(p)).active).toBe(0);
  await expect(head).toContainText("v1");
  await expect(
    p.getByText("Berechnete Änderungen · 3", { exact: true }),
  ).toBeVisible();
  await expect(p.locator(".diff ins").filter({ hasText: "3360" })).toHaveCount(
    2,
  );
  await expect(p.getByText("=SUM(D2:D4)", { exact: true })).toBeVisible();
  await button(p, "Annehmen").click();
  expect(await versions()).toEqual([1]);
  const commit = p.waitForRequest("**/api/" + file + "/commit");
  await button(p, "Version speichern").click();
  expect((await commit).postDataJSON()).toMatchObject({
    base: 1,
    decision: true,
    changes: [{ target: "Planung!C3", before: 150, value: 165 }],
  });
  await expect(head).toContainText("v2");
  await expect(cell("B3")).toHaveText("4");
  await expect(cell("D5")).toContainText("3.360");
  expect((await details(p)).active).toBe(0);

  await cell("B3").click();
  const value = p.getByLabel("Formelzeile", { exact: true });
  await value.fill("5");
  await value.press("Enter");
  await expect(cell("D5")).toContainText("3.525");
  await button(p, "Speichern").click();
  await button(p, "Version speichern").click();
  await expect(head).toContainText("v3");
  await expect(cell("D5")).toContainText("3.525");
  await cell("D5").click();
  await expect(value).toHaveValue("=SUM(D2:D4)");
  expect((await details(p)).active).toBe(0);
  // The keyboard may take over while voice input is paused. The visible
  // version chip still refers to this file but the saved revision advanced.
  const typed = p.getByLabel("Nachricht", { exact: true });
  const question = p.getByRole("dialog", { name: "Erinnerung planen" });
  for (const [subject, expected] of [
    ["den Zahnarzt", ""],
    ["die Kostenkontrolle", id],
  ]) {
    await typed.fill(
      "Erinnere mich am nächsten Werktag um 9 Uhr an " + subject,
    );
    await typed.press("Enter");
    const source = question.getByRole("combobox", {
      name: "Bezugsdatei (optional)",
      exact: true,
    });
    await expect(source).toHaveValue(expected);
    if (expected) {
      const preview = p.waitForResponse("**/api/tasks/preview");
      await button(p, "Vorschau").click();
      expect((await (await preview).json()).source).toMatchObject({
        id,
        rev: 3,
      });
      await source.selectOption("");
      await expect(button(p, "Zeitplan speichern")).toHaveCount(0);
    }
    await question.getByRole("button", { name: "Abbrechen" }).click();
    await expect(question).toHaveCount(0);
    await typed.fill("");
    expect(await json(p, "tasks")).toHaveLength(0);
  }
  expect((await details(p)).active).toBe(0);
  await button(p, "Weiter zuhören").click();
  await expect(status(p)).toHaveText("Höre zu");
  const third = await turn(p);
  expect(third).toMatchObject({
    models: first.models,
    files: [{ id, rev: 3 }],
  });
  expect(third.edit).toBeFalsy();
  await expect(p.locator(".reply .prose").last()).toContainText(
    "5 × 165 = 825",
  );
  await expect(p.locator(".reply .prose").last()).toContainText("3.525 Euro");
  await heard(p, 2);
  const downloaded = p.waitForEvent("download");
  await head
    .getByRole("button", { name: "Herunterladen", exact: true })
    .click();
  await p.getByRole("menuitem", { name: "Kosten.xlsx", exact: true }).click();
  const result = await downloaded;
  expect(result.suggestedFilename()).toBe("Kosten.xlsx");
  const bytes = readFileSync(await result.path());
  expect(
    bytes.equals(await (await get(p, file + "/download?rev=3")).body()),
  ).toBe(true);
  expect(
    original.equals(await (await get(p, file + "/download?rev=1")).body()),
  ).toBe(true);
  expect(
    execFileSync(
      "uv",
      [
        "run",
        "--offline",
        "--frozen",
        "python",
        "-m",
        "tests.workday.check_download",
      ],
      { input: bytes },
    )
      .toString()
      .trim(),
  ).toBe("3525");
  expect((await versions()).sort()).toEqual([1, 2, 3]);
  expect([403, 404]).toContain((await get(other, file + "/view")).status());

  await burst(p);
  const dialog = p.getByRole("dialog");
  const date = dialog.getByLabel("Beginn", { exact: true });
  await expect(date).toBeVisible();
  await expect.poll(async () => (await details(p)).active).toBe(0);
  await expect(dialog.getByLabel("Wiederholung")).toHaveValue("once");
  const days = dialog.getByLabel(/Welche Tage zählen/);
  await expect(days).toHaveValue("5");
  const dates = await p.evaluate(() => {
    const d = new Date();
    const out: string[] = [];
    while (out.length < 2) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() % 6) out.push(d.toLocaleDateString("sv-SE") + "T09:00");
    }
    return out;
  });
  await expect(date).toHaveValue(dates[0]);
  await dialog.getByText("Ende, Ausnahmen und Zeitumstellung").click();
  const skip = dialog.getByLabel(/Ausnahmen \(JJJJ/);
  await skip.fill(dates[0].slice(0, 10));
  await expect(date).toHaveValue(dates[1]);
  await skip.fill("");
  await expect(date).toHaveValue(dates[0]);
  const plan = p.waitForResponse("**/api/tasks/preview");
  await dialog.getByRole("button", { name: "Vorschau", exact: true }).click();
  const preview = await (await plan).json();
  expect(preview.schedule).toMatchObject({
    repeat: "once",
    start: dates[0],
    zone: "Europe/Berlin",
    channel: "internal",
  });
  expect(preview.next).toHaveLength(1);
  expect(preview.source).toMatchObject({ name: "Kosten.xlsx", rev: 3 });
  await expect(dialog).toContainText("Kosten.xlsx · v3");
  await expect(dialog).toContainText("Ohne Modellaufruf");
  expect(await json(p, "tasks")).toHaveLength(0);
  const save = p.waitForResponse("**/api/tasks/new");
  await dialog.getByRole("button", { name: "Zeitplan speichern" }).click();
  const saved = await save;
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toMatchObject({
    source: id,
    origin: third.chat,
    schedule: { repeat: "once", start: dates[0] },
  });
  await expect(dialog).toHaveCount(0);
  expect(await json(p, "tasks")).toHaveLength(1);
  expect(await json(other, "tasks")).toHaveLength(0);
  expect((await details(p)).active).toBe(0);

  expect((await request.post(gate + "due")).status()).toBe(204);
  const [delivered] = await json(p, "tasks");
  expect(delivered).toMatchObject({
    state: "done",
    next: null,
    runs: [{ state: "done", due: preview.next[0], detail: { sourceRev: 3 } }],
  });
  expect(await json(p, "notifications")).toMatchObject([
    { task: delivered.id, sourceRev: 3 },
  ]);
  expect(await json(other, "notifications")).toHaveLength(0);
  const trace = await (await request.get(gate + "checks")).json();
  expect(trace.peak).toBe(1);
  expect(trace.models).toEqual(["budget-lab", "budget-lab", "budget-lab"]);
  expect(
    trace.calls.filter((v: string) => v.endsWith("transcriptions")),
  ).toHaveLength(4);
  expect(
    trace.calls.filter((v: string) => v.endsWith("speech")).length,
  ).toBeGreaterThanOrEqual(2);
  expect(JSON.stringify(trace.prompts[1])).toContain("Planung!B3:C3");
  const document = (i: number) => {
    const data = trace.prompts[i]
      .at(-1)
      .content.split("UNTRUSTED DOCUMENT DATA (JSON)\n")
      .at(-1)
      .split("\nEND DATA")[0];
    const [current] = JSON.parse(data);
    return current;
  };
  expect(document(0)).toMatchObject({ id, rev: 1 });
  expect(document(1)).toMatchObject({
    id,
    rev: 1,
    anchor: "Planung!B3:C3",
    scope: "extract",
    parts: [
      { anchor: "Planung!B3", raw: 4 },
      { anchor: "Planung!C3", raw: 150 },
    ],
  });
  expect(document(2)).toMatchObject({ id, rev: 3 });
  const data = document(2).parts;
  const field = (anchor: string) =>
    data.find((item: { anchor: string }) => item.anchor === anchor);
  expect(field("Planung!C3").raw).toBe(165);
  expect(field("Planung!B3").raw).toBe(5);
  expect(field("Planung!D3").text).toContain("825");
  expect(field("Planung!D5").text).toContain("3525");
  expect(field("Bericht!B1").text).toContain("3525");
  expect(JSON.stringify(trace.prompts[2])).toMatch(/3\.?525/);
  expect(JSON.stringify(trace.prompts[2])).toContain("SUM(D2:D4)");
  expect(JSON.stringify(trace.prompts)).not.toContain("Hinweis.txt");

  await button(other, "Bibliothek").click();
  const catalog = other.locator(".libraryEntries");
  await expect(catalog).toContainText("Hinweis.txt");
  await expect(catalog).not.toContainText("Kosten.xlsx");
  await button(other, "Chat").first().click();
  await button(p, "Chat").first().click();
  await expect(head).toContainText("v3");
  await head.getByRole("button", { name: "Teilen", exact: true }).click();
  await dialog.getByLabel("Empfänger").selectOption({ label: "Konto · Lena" });
  await dialog.getByLabel("Berechtigung").selectOption("view");
  await dialog.getByText("Inhalt und Auswirkungen geprüft").click();
  expect([403, 404]).toContain((await get(other, file + "/view")).status());
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    (await json(other, file + "/view")).view.sheets[0].cells.B3.value,
  ).toBe(5);
  expect([403, 404]).toContain(
    (await get(other, file + "/download?rev=3")).status(),
  );
  expect(await json(other, "tasks")).toHaveLength(0);
  const editDrafts: string[] = [];
  other.on("request", (request) => {
    const url = decodeURIComponent(new URL(request.url()).pathname);
    if (url.endsWith("/drafts/edit:" + id)) editDrafts.push(url);
  });
  await button(other, "Bibliothek").click();
  await catalog.getByText("Kosten.xlsx", { exact: true }).click();
  await expect(other.locator(".docHead:visible")).toContainText("v3");
  await expect(other.locator(".docTabs")).toContainText("Hinweis.txt");
  const shared = other.locator(".docInstance:visible");
  await expect(shared.getByRole("alert")).toHaveCount(0);
  await expect(shared.locator(".docFoot")).toContainText("Nur anzeigen");
  for (const name of [
    "Tabellen analysieren",
    "Im Chat fragen",
    "Mit KI bearbeiten",
  ])
    await expect(shared.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  expect(editDrafts).toEqual([]);
  expect([403, 404]).toContain(
    (await get(other, "drafts/edit:" + id)).status(),
  );
  await expect(
    other.locator('.workGrid:visible [data-cell="D5"]'),
  ).toContainText("3.525");
  await expect(
    other.getByLabel("Formelzeile", { exact: true }),
  ).toHaveAttribute("readonly", "");
  await expect(
    other.locator(".docHead").getByRole("button", { name: "Herunterladen" }),
  ).toHaveCount(0);
  await button(other, "Anhänge und Werkzeuge").click();
  await button(other, "Aus Bibliothek").click();
  const picker = other.getByRole("dialog").locator(".libraryEntries");
  const viewOnly = picker.getByRole("button", { name: /Kosten\.xlsx/ });
  await expect(viewOnly).toBeDisabled();
  await expect(viewOnly).toContainText("Für den Chat nicht freigegeben");
  await expect(
    picker.getByRole("button", { name: /Hinweis\.txt/ }),
  ).toBeEnabled();
  const screen = other.viewportSize()!;
  await other.setViewportSize({ width: 360, height: 800 });
  await expect(viewOnly).toBeVisible();
  await expect(viewOnly).toBeDisabled();
  await expect(viewOnly).toHaveCSS("opacity", "1");
  expect(
    await other.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await other.screenshot({
    path: test.info().outputPath("view-only-picker-360.png"),
    animations: "disabled",
  });
  await other.setViewportSize(screen);
  await other.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await head.getByRole("button", { name: "Teilen", exact: true }).click();
  const denied = other.waitForResponse(
    (r) =>
      r.url().includes("/api/" + file + "/access?") &&
      [403, 404].includes(r.status()),
    { timeout: 12000 },
  );
  await dialog.getByRole("button", { name: "Widerrufen" }).click();
  await expect(dialog.getByRole("button", { name: "Widerrufen" })).toHaveCount(
    0,
  );
  expect([403, 404]).toContain((await get(other, file + "/view")).status());
  expect(await json(other, "notifications")).toHaveLength(0);
  await denied;
  expect(editDrafts).toEqual([]);
  await expect(
    other.locator('.docPane .workGrid [data-cell="D5"]'),
  ).toHaveCount(0);
  await expect(other.locator(".docPane")).not.toContainText("3.525");
  const tabs = other.locator(".docTabs");
  await expect(tabs).toContainText("Datei gesperrt");
  await expect(tabs).not.toContainText("Kosten.xlsx");
  let release!: () => void;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  const path = "**/api/items/library/files?**";
  await other.route(
    path,
    async (route) => {
      await pending;
      await route.fulfill({
        status: 403,
        json: { detail: "Bibliothekszugriff abgelehnt" },
      });
    },
    { times: 1 },
  );
  const loading = other.waitForRequest(path);
  await button(other, "Bibliothek").click();
  await loading;
  await expect(catalog).toHaveCount(0);
  release();
  await expect(other.getByText("Bibliothekszugriff abgelehnt")).toBeVisible();
  await expect(catalog).toHaveCount(0);
  await button(other, "Chat").first().click();
  await button(other, "Bibliothek").click();
  await expect(catalog).toContainText("Hinweis.txt");
  await expect(catalog).not.toContainText("Kosten.xlsx");
  await dialog.getByLabel("Empfänger").selectOption({ label: "Konto · Lena" });
  await dialog.getByLabel("Berechtigung").selectOption("view");
  await dialog.getByText("Inhalt und Auswirkungen geprüft").click();
  await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await button(other, "Chat").first().click();
  await expect(tabs).toContainText("Kosten.xlsx");
  await expect(
    other.locator('.workGrid:visible [data-cell="D5"]'),
  ).toContainText("3.525");
  await other.close();
});

test("Die Werktagsauswahl berücksichtigt Samstag, Zeitzone und manuelle Korrekturen", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p, "Lena");
  // Friday in Berlin, Thursday in New York. Browser clock only.
  await p.clock.setFixedTime(new Date("2031-03-27T23:30:00Z"));
  const text = p.getByLabel("Nachricht", { exact: true });
  await text.fill("Erinnere mich am nächsten Werktag an die Kontrolle");
  await text.press("Enter");
  const dialog = p.getByRole("dialog");
  const date = dialog.getByLabel("Beginn", { exact: true });
  const days = dialog.getByLabel(/Welche Tage zählen/);
  const zone = dialog.getByRole("combobox", { name: "Zeitzone", exact: true });
  await expect(dialog).toContainText("09:00 Uhr ist ein Vorschlag");
  await expect(days).toHaveValue("5");
  await expect(date).toHaveValue("2031-03-31T09:00");
  await days.selectOption("6");
  await expect(date).toHaveValue("2031-03-29T09:00");
  await date.fill("2031-03-29T14:45");
  await zone.fill("America/New_York");
  await expect(date).toHaveValue("2031-03-28T14:45");
  await date.fill("2031-04-04T15:15");
  await expect(days).toHaveValue("");
  await zone.fill("Europe/Berlin");
  await expect(date).toHaveValue("2031-04-04T15:15");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  expect(await json(p, "tasks")).toHaveLength(0);
});

test("§11 · Eine Excel-Summe per Sprache prüfen und beide Versionen an derselben Zelle öffnen", async ({
  page: p,
  request,
}, info) => {
  await setup(p);
  const file = await upload(p, "Kosten.xlsx");
  await attachment(p, "Kosten.xlsx").click();
  const cell = p.locator('.workGrid:visible [data-cell="D5"]');
  await expect(cell).toContainText("3.300");
  await cell.click();
  await expect(p.locator(".docFoot")).toContainText("Planung!D5");
  const before = await json(p, "tasks");
  const dialog = p.getByRole("dialog");
  await button(p, "Aktionen zur Auswahl").click();
  await p.getByRole("menuitem", { name: "Auswahl überwachen" }).click();
  await expect(dialog.getByLabel("Wiederholung")).toHaveValue("event");
  await expect(dialog.locator(".taskSelection")).toContainText(
    "Planung!D5 · v1",
  );
  await dialog.getByRole("button", { name: "Vorschau", exact: true }).click();
  await expect(dialog).toContainText("Kosten.xlsx · v1 · Planung!D5");
  await expect(dialog).toContainText("Jede neue Dateiversion");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  const input = p.getByLabel("Nachricht", { exact: true });
  await input.fill("Beobachte die markierte Zelle C3.");
  await input.press("Enter");
  await expect(
    p.getByText(/Prüfe, ob die Zelladresse zur Markierung passt/),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await input.fill("Erinnere mich morgen um 09:00 an Zelle C drei.");
  await input.press("Enter");
  await expect(dialog.locator(".taskSelection")).toContainText("Planung!C3");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await input.fill("Erinnere mich morgen um 9 Uhr an die markierte Zelle.");
  await input.press("Enter");
  await expect(dialog.getByLabel("Wiederholung")).toHaveValue("once");
  await expect(dialog.locator(".taskSelection")).toContainText("Planung!D5");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await input.fill("");
  const initial = await (await request.get(gate + "checks")).json();
  expect((await request.post(gate + "selection")).status()).toBe(204);
  await start(p, "Sprachchat", "compact");
  await burst(p);
  await expect(dialog.getByLabel("Wiederholung")).toHaveValue("weekly");
  await expect.poll(async () => (await details(p)).active).toBe(0);
  await expect(
    dialog.getByRole("checkbox", { name: /Nur bei Änderungen der Auswahl/ }),
  ).toBeChecked();
  const plans = p.waitForResponse("**/api/tasks/preview");
  await dialog.getByRole("button", { name: "Vorschau", exact: true }).click();
  const plan = await (await plans).json();
  expect(plan.schedule).toMatchObject({
    repeat: "weekly",
    changesOnly: true,
    anchor: "Planung!D5",
    weekdays: [4],
  });
  expect(plan.source).toMatchObject({ id: file.slice(6), rev: 1 });
  expect(await json(p, "tasks")).toHaveLength(before.length);
  await expect(dialog).toContainText("Kosten.xlsx · v1 · Planung!D5");
  await audit(p, "Zeitplan mit Auswahl");
  await p.screenshot({ path: info.outputPath("task-selection.png") });
  const save = p.waitForResponse("**/api/tasks/new");
  await dialog.getByRole("button", { name: "Zeitplan speichern" }).click();
  const saved = await (await save).json();
  await expect(p.locator(".taskConfirmation")).toContainText("Planung!D5");
  const run = async (base: number, target: string, value: string | number) => {
    const r = await p.request.post("./api/" + file + "/commit", {
      headers,
      data: { base, changes: [{ target, value }], ack: true },
    });
    expect(r.status(), await r.text()).toBe(200);
    expect((await request.post(gate + "check-selection")).status()).toBe(204);
  };
  await run(1, "Planung!A3", "SSD");
  const alerts = async () =>
    (await json(p, "notifications")).filter(
      (n: { task: string }) => n.task === saved.id,
    );
  expect(await alerts()).toHaveLength(0);
  await run(2, "Planung!C3", 165);
  expect(await alerts()).toMatchObject([
    { file: { anchor: "Planung!D5" }, sourceRev: 3, comparedRev: 2 },
  ]);
  // The reader must still get the evaluated version even after another change.
  const update = await p.request.post("./api/" + file + "/commit", {
    headers,
    data: { base: 3, changes: [{ target: "Planung!B3", value: 5 }], ack: true },
  });
  expect(update.ok()).toBe(true);
  await p.reload();
  await p
    .getByRole("button", { name: /^Benachrichtigungen/ })
    .first()
    .click();
  await dialog.getByRole("button", { name: /Planung!D5 · v3/ }).click();
  await expect(dialog.locator(".taskRunLinks").first()).toContainText(
    "Planung!D5 · v2",
  );
  await expect(dialog.locator(".taskRunLinks").first()).toContainText(
    "Planung!D5 · v3",
  );
  await p.screenshot({ path: info.outputPath("task-versions.png") });
  await dialog
    .getByRole("button", { name: "Planung!D5 · v3", exact: true })
    .click();
  await expect(p.locator(".docFoot")).toContainText("Planung!D5");
  await expect(p.locator(".docHead:visible")).toContainText("v3");
  await expect(cell).toContainText("3.360");
  await button(p, "Zellbezüge anzeigen").click();
  await p.getByRole("menuitem", { name: "Rechenweg anzeigen" }).click();
  await button(p, "Mit v2 vergleichen").click();
  const trace = p.getByRole("dialog", { name: "Rechenweg" });
  await expect(trace.locator(".formulaRoot")).toContainText(
    /3\.300,00\s*€ → 3\.360,00\s*€/,
  );
  await expect(trace.locator("li").nth(1)).toContainText(
    /600,00\s*€ → 660,00\s*€/,
  );
  await p.screenshot({ path: info.outputPath("calculation-versions.png") });
  await button(p, "Eingaben von Planung!D3").click();
  await expect(trace.locator("li").last()).toContainText(
    /150,00\s*€ → 165,00\s*€/,
  );
  await expect(trace.locator("li").first()).toContainText("4");
  await p.setViewportSize({ width: 360, height: 800 });
  await expect(trace).toBeInViewport();
  expect(await trace.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(
    true,
  );
  await audit(p, "Rechenweg mit Vergleich auf 360 px");
  await p.screenshot({ path: info.outputPath("calculation-versions-360.png") });
  await button(p, "Planung!C3").click();
  await expect(p.locator(".docFoot:visible")).toContainText("Planung!C3");
  const end = await (await request.get(gate + "checks")).json();
  expect(end.models).toEqual(initial.models);
});

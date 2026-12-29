import { test, expect, type Page } from "@playwright/test";
import {
  real,
  button,
  status,
  question,
  details,
  setup,
  start,
  burst,
} from "./session";

test.skip(real, "Local command tests provide a deterministic transcription");

async function workbook(p: Page) {
  await setup(p);
  await question(p).fill("");
  await button(p, "Dokument erstellen").click();
  await p.getByRole("dialog").locator("select").selectOption("xlsx");
  await p.getByText("Beispiel „Kosten.xlsx“", { exact: false }).click();
  await button(p, "Erstellen und öffnen").click();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  await p.locator('[data-cell="C3"]').click();
  await expect(p.locator(".docFoot")).toContainText("Planung!C3");
}

test("T15 · Nur die markierte Zelle per Sprache ändern und am Bildschirm bestätigen", async ({
  page: p,
}) => {
  await workbook(p);
  const text = "Erhöhe die markierte Zelle um zehn Prozent.";
  await p.route("**/api/voice/stt", (r) => r.fulfill({ json: { text } }));
  const tts: string[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/voice/tts")) tts.push(r.postDataJSON().text);
  });
  await start(p, "Sprachchat", "compact");
  await question(p).fill("Persönlicher Entwurf");
  const sent = p.waitForRequest("**/api/send");
  await burst(p);
  const body = (await sent).postDataJSON();
  expect(body).toMatchObject({
    text,
    edit: true,
    files: [{ rev: 1, anchor: "Planung!C3" }],
  });
  await expect(status(p)).toHaveText("Warte auf Freigabe");
  await expect(p.locator('.voiceOrb[data-state="approval"]')).toBeVisible();
  await expect.poll(async () => (await details(p)).active).toBe(0);
  await expect(p.locator(".docHead")).toContainText("v1");
  await expect(question(p)).toHaveValue("Persönlicher Entwurf");
  await question(p).fill("");
  await expect(button(p, "Annehmen")).toBeEnabled();
  expect(tts).toEqual([]);
  await button(p, "Annehmen").click();
  await button(p, "Version speichern").click();
  await expect(p.locator(".docHead")).toContainText("v2");
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.360");
  expect((await details(p)).active).toBe(0);
  await button(p, "Weiter zuhören").click();
  await expect(status(p)).toHaveText("Höre zu");
  await button(p, "Auflegen").click();
});

test("Späte Erkennung nach Zellwechsel löst keinen Modellaufruf aus", async ({
  page: p,
}) => {
  await workbook(p);
  let release!: () => void;
  const ready = new Promise<void>((r) => {
    release = r;
  });
  let sends = 0;
  p.on("request", (r) => {
    if (/\/api\/(send|plan)$/.test(r.url())) sends++;
  });
  await p.route("**/api/voice/stt", async (r) => {
    await ready;
    await r.fulfill({ json: { text: "Ändere die markierte Zelle auf 165" } });
  });
  await start(p, "Sprachchat", "compact");
  let audio = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/api/voice/stt")) audio++;
  });
  await burst(p, 800);
  await expect(p.locator(".voiceBox")).toHaveAttribute(
    "data-input",
    "recording",
  );
  await p.locator('[data-cell="B3"]').click();
  await expect(p.getByText(/Gesprächskontext hat sich geändert/)).toBeVisible();
  expect(audio).toBe(0);
  await p.locator('[data-cell="C3"]').click();
  const pending = p.waitForRequest("**/api/voice/stt");
  await burst(p);
  await pending;
  await p.locator('[data-cell="B3"]').click();
  await expect(p.locator(".docFoot")).toContainText("Planung!B3");
  release();
  await expect(p.getByText(/Gesprächskontext hat sich geändert/)).toBeVisible();
  await expect(status(p)).toHaveText("Höre zu");
  expect(sends).toBe(0);
  await button(p, "Auflegen").click();
  // This interrupted turn leaves an unsent workbook in the shared test
  // account's draft. Finish removing it before starting a plain voice chat.
  const saved = p.waitForResponse(
    (r) =>
      r.url().includes("/api/drafts/") &&
      r.request().method() === "PUT" &&
      !r.request().postDataJSON().files?.length &&
      r.ok(),
  );
  await button(p, "Entfernen Kosten.xlsx").click();
  await saved;
});

for (const [label, text] of [
  ["Aufgabe", "Erinnere mich jeden Montag um 8 Uhr an den Bericht"],
  ["Gedächtnis", "Merk dir, dass ich Beträge in Euro sehen möchte"],
]) {
  test(
    label + " per Sprache öffnet nur eine Vorschau und hält das Mikrofon an",
    async ({ page: p }) => {
      await setup(p);
      await question(p).fill("");
      let writes = 0;
      p.on("request", (r) => {
        if (
          /\/api\/(send|plan)$/.test(r.url()) ||
          (/\/api\/(tasks|memory)/.test(r.url()) &&
            ["PUT", "DELETE", "PATCH"].includes(r.method()))
        )
          writes++;
      });
      await p.route("**/api/voice/stt", (r) => r.fulfill({ json: { text } }));
      await start(p);
      await burst(p);
      await expect(p.locator(".voiceDialog")).toHaveCount(0);
      const dialog = p.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", {
          name: label === "Aufgabe" ? "Vorschau" : "Speichern",
          exact: true,
        }),
      ).toBeVisible();
      await expect.poll(async () => (await details(p)).active).toBe(0);
      expect(writes).toBe(0);
      await p.keyboard.press("Escape");
      await expect(status(p)).toHaveText("Mikrofon aus");
      expect(await details(p)).toMatchObject({
        asked: 1,
        active: 0,
        tracks: ["ended"],
      });
      await button(p, "Auflegen").click();
    },
  );
}

test("Sprachchat übernimmt eine dauerhafte Vorliebe aus dem endgültigen Transkript", async ({
  page: p,
}) => {
  await setup(p);
  await p.locator(".sidebar .profile").click();
  await p.getByRole("menuitem", { name: "Einstellungen" }).click();
  await button(p, "Gedächtnis").click();
  const saved = p.waitForResponse(
    (r) => r.url().endsWith("/api/profile") && r.request().method() === "PATCH",
  );
  await p.getByLabel("Neue Erinnerungen").selectOption("auto");
  expect((await saved).ok()).toBe(true);
  await button(p, "Chat").click();
  const text = "Ich mag kurze und präzise Antworten. Wie funktioniert Docker?";
  await p.route("**/api/voice/stt", (r) => r.fulfill({ json: { text } }));
  await start(p);
  await burst(p);
  await expect(status(p)).toHaveText("Spreche");
  await button(p, "Auflegen").click();
  const receipt = p.locator(".question .memorySaved");
  await expect(receipt).toContainText("Ich bevorzuge kurze Antworten.");
  await expect(receipt).not.toContainText("Docker");
  await button(p, "Rückgängig").click();
  await expect(receipt).toHaveCount(0);
});

import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";

const click = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const prompt = "Ich mag kurze und präzise Antworten. Wie funktioniert Docker?";
const stored = "Ich bevorzuge kurze Antworten.";

async function send(page: Page, text: string) {
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(text);
  await input.press("Enter");
  await expect(page.locator(".reply .prose").last()).toContainText(
    "Arbeitsmappe",
  );
}

async function mode(page: Page, value: string) {
  await page.locator(".sidebar .profile").click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  await click(page, "Gedächtnis");
  const select = page.getByLabel("Neue Erinnerungen");
  const updated = page.waitForResponse(
    (r) => r.url().endsWith("/api/profile") && r.request().method() === "PATCH",
  );
  await select.selectOption(value);
  expect((await updated).ok()).toBe(true);
  await expect(select).toHaveValue(value);
}
test("T17 · saved excerpt, focused management and immediate undo on a narrow screen", async ({
  page,
}) => {
  await login(page, "Mira");
  await page.setViewportSize({ width: 375, height: 812 });
  await send(page, prompt);
  const receipt = page.locator(".question .memorySaved");
  await expect(receipt.getByRole("status")).toContainText(stored);
  await expect(receipt).not.toContainText("Docker");
  await expect(
    receipt.getByRole("button", { name: "Rückgängig" }),
  ).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await click(page, "Verwalten");
  const panel = page.getByRole("dialog");
  await expect(panel.locator(".entryName strong")).toHaveText(stored);
  await expect(panel).toContainText(
    "Neue Erinnerungen kannst du unabhängig davon speichern",
  );
  await page.keyboard.press("Escape");
  const removed = page.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" &&
      /\/api\/memory\/[^?]+\?base=\d+$/.test(r.url()),
  );
  await click(page, "Rückgängig");
  expect((await removed).ok()).toBe(true);
  await expect(receipt).toHaveCount(0);
  expect(await (await page.request.get("/api/memory")).json()).toEqual([]);
  await page.reload();
  await expect(page.locator(".question .bubble")).toHaveText(prompt);
  await expect(receipt).toHaveCount(0);
});

test("T17 · ask mode reviews only the extracted preference and never the question", async ({
  page,
}) => {
  await login(page, "Lena");
  await mode(page, "ask");
  await expect(
    page.getByText("Du prüfst jeden Vorschlag", { exact: false }),
  ).toBeVisible();
  await click(page, "Neuer Chat");
  await send(page, prompt);
  await expect(page.locator(".memorySaved")).toHaveCount(0);
  await click(page, "Prüfen");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: "Inhalt" })).toHaveValue(
    stored,
  );
  await page.keyboard.press("Escape");
  await page
    .locator(".memoryOffer")
    .getByRole("button", { name: "Nein" })
    .click();
  await expect(page.locator(".memoryOffer")).toHaveCount(0);
  expect(await (await page.request.get("/api/memory")).json()).toEqual([]);
  await mode(page, "off");
  await click(page, "Neuer Chat");
  await send(page, prompt);
  await expect(page.locator(".memoryNotice")).toHaveCount(0);
});

test("T17 · no controls or memory fetch for another message author", async ({
  page,
}) => {
  await login(page, "Jana");
  await send(page, "Ich nutze regelmäßig Docker.");
  await expect(page.locator(".memoryReceipt span")).toHaveText(
    "Ich nutze Docker.",
  );
  // Exercise the UI guard even if a stale conversation response still carries
  // a reference. Only the local, synthetic response is modified.
  let masked = false;
  await page.route(/\/api\/chats\/[^/?]+$/, async (route) => {
    const response = await route.fetch();
    const chat = await response.json();
    for (const msg of chat.messages) {
      if (msg.meta.memorySaved) {
        msg.owner = "another-synthetic-user";
        masked = true;
      }
    }
    await route.fulfill({ response, json: chat });
  });
  const reads: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/memory")) reads.push(r.url());
  });
  await page.reload();
  await expect(page.locator(".question .bubble")).toContainText("Docker");
  expect(masked).toBe(true);
  await expect(page.locator(".memoryNotice")).toHaveCount(0);
  expect(reads).toEqual([]);
  await page.unrouteAll();
  await page.reload();
  await page
    .locator(".memorySaved")
    .getByRole("button", { name: "Rückgängig" })
    .click();
  await expect(page.locator(".memorySaved")).toHaveCount(0);
});

test("T17 · stale English Undo cannot delete a later edit", async ({
  page,
}) => {
  await login(page, "Anton");
  await send(page, "Bitte antworte immer auf Deutsch.");
  const notice = page.locator(".memorySaved");
  await expect(notice).toBeVisible();
  const headers = { "X-Chatbob": "1" };
  const language = (lang: string) =>
    page.request.patch("/api/profile", { headers, data: { lang } });
  expect((await language("en")).ok()).toBe(true);
  await page.reload();
  await expect(notice).toContainText("Personal preference saved");
  await expect(notice.getByRole("button", { name: "Manage" })).toBeVisible();
  const [original] = await (await page.request.get("/api/memory")).json();
  const endpoint = "/api/memory/" + original.id;
  const edited = await page.request.put(endpoint, {
    headers,
    data: {
      base: original.updated,
      text: "Bitte antworte immer auf Englisch.",
    },
  });
  expect(edited.ok()).toBe(true);
  const newer = await edited.json();
  const rejected = page.waitForResponse(
    (r) => r.request().method() === "DELETE" && r.url().includes(endpoint),
  );
  await notice.getByRole("button", { name: "Undo" }).click();
  expect((await rejected).status()).toBe(409);
  await expect(notice).toHaveCount(0);
  const [remaining] = await (await page.request.get("/api/memory")).json();
  expect(remaining.text).toBe("Bitte antworte immer auf Englisch.");
  expect(
    (
      await page.request.delete(endpoint + "?base=" + newer.updated, {
        headers,
      })
    ).ok(),
  ).toBe(true);
  expect((await language("de")).ok()).toBe(true);
});

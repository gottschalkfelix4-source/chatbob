import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";

function click(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true }).click();
}
async function memory(page: Page) {
  await page.locator(".sidebar .profile").click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  await click(page, "Gedächtnis");
}
async function showContext(page: Page) {
  await page
    .locator(".reply")
    .last()
    .getByRole("button", { name: "Mehr", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Verwendeter Kontext" }).click();
  await expect(page.getByRole("dialog")).toContainText("Verwendeter Kontext");
}
async function send(page: Page, text: string) {
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(text);
  const plan = page.waitForResponse((r) => r.url().endsWith("/api/plan"));
  await input.press("Enter");
  await expect(page.locator(".reply .prose").last()).toContainText(
    "Arbeitsmappe",
  );
  return (await plan).json();
}

test("T17 · paused row, reindex, shared deletion preview and fresh answer", async ({
  page,
}) => {
  await login(page, "Mira");
  await send(page, "Bitte antworte immer auf Deutsch.");
  await expect(
    page.getByText("Persönliche Präferenz gespeichert"),
  ).toBeVisible();
  await memory(page);
  await click(page, "Pausieren");
  await expect(page.locator(".entryName")).toContainText("Pausiert");
  const search = page.getByRole("checkbox", {
    name: /In früheren privaten Chats suchen/,
  });
  await search.click();
  await expect(search).toBeChecked();
  await click(page, "Verlauf neu indexieren");
  await expect(
    page.getByText("Lokal aktualisiert", { exact: false }),
  ).toContainText("0 Beiträge");
  await click(page, "Neuer Chat");
  const muted = await send(page, "Sprache und Ansprache");
  expect(muted.context).toEqual([]);
  await memory(page);
  await click(page, "Wieder verwenden");
  await expect(page.getByRole("button", { name: "Pausieren" })).toBeVisible();
  await click(page, "Neuer Chat");
  const enabled = await send(page, "Zusammenfassung");
  expect(enabled.context.map((r: { kind: string }) => r.kind)).toEqual([
    "memory",
  ]);
  await showContext(page);
  await click(page, "Eintrag ansehen");
  await expect(page.getByRole("dialog").locator(".entryName")).toContainText(
    "Bitte antworte immer auf Deutsch.",
  );
  await page.keyboard.press("Escape");
  await memory(page);
  await click(page, "Vergessen");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2 Nachrichten");
  await dialog.getByRole("checkbox", { name: /Ursprungschats/ }).check();
  await page.keyboard.press("Escape");
  await click(page, "Vergessen");
  await expect(
    dialog.getByRole("checkbox", { name: /Ursprungschats/ }),
  ).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: /Ursprungschats/ }).check();
  const response = page.waitForResponse(
    (r) =>
      r.url().includes("/api/memory/") && r.request().method() === "DELETE",
  );
  await click(page, "Jetzt vergessen");
  expect(await (await response).json()).toEqual({ deleted: 1, trashed: 1 });
  await expect(page.getByText("Noch keine Einträge")).toBeVisible();
  await click(page, "Verlauf neu indexieren");
  await expect(
    page.getByText("Lokal aktualisiert", { exact: false }),
  ).toBeVisible();
  await click(page, "Neuer Chat");
  const after = await send(page, "Gewünschte Antwortform");
  expect(after.context).toEqual([]);
});

test("T17 · explicit conflict review, duplicate, filter and narrow profile", async ({
  page,
}) => {
  await login(page, "Anton");
  await memory(page);
  const dialog = page.getByRole("dialog");
  const enter = async (text: string) => {
    await click(page, "Eintrag");
    await dialog.getByRole("textbox", { name: "Inhalt" }).fill(text);
    await click(page, "Speichern");
  };
  await enter("Bitte antworte kurz.");
  await expect(dialog).toHaveCount(0);
  await enter("Ich bevorzuge knappe Antworten.");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".entryName")).toHaveCount(1);
  await enter("Bitte antworte ausführlich.");
  await expect(dialog).toContainText("Ähnliche Präferenz gefunden");
  await dialog.getByRole("button", { name: /Ersetzen/ }).click();
  await expect(dialog).toContainText("Ersetzt");
  await click(page, "Speichern");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".entryName")).toContainText("ausführlich");
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("button", { name: "Pausieren" })).toBeVisible();
  await page.getByLabel("Erinnerungen filtern").selectOption("paused");
  await click(page, "Keine Treffer · Filter zurücksetzen");
  await expect(page.locator(".entryName")).toContainText("ausführlich");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  const rect = await page.locator(".entryName").boundingBox();
  expect(rect!.width).toBeGreaterThan(220);
});

test("T17 · open history precisely and redo without that source", async ({
  page,
}) => {
  await login(page, "Jana");
  await send(page, "Nordlicht Sonde 241");
  await click(page, "Neuer Chat");
  const plan = await send(page, "Was war das Nordlicht?");
  expect(plan.context).toHaveLength(1);
  expect(plan.context[0].kind).toBe("history");
  await showContext(page);
  await click(page, "Ursprung öffnen");
  await expect(page.locator(".question").first()).toContainText(
    "Nordlicht Sonde 241",
  );
  await click(page, "Neuer Chat");
  await send(page, "Frage zur Sonde");
  await showContext(page);
  const retry = page.waitForResponse((r) => r.url().endsWith("/api/plan"));
  await click(page, "Erneut ohne diesen Chat");
  expect((await (await retry).json()).context).toEqual([]);
});

import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const click = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const state = async (page: Page) =>
  (await page.request.get("/api/admin/state")).json();
const tab = async (page: Page, name: string) => {
  await page
    .locator(".tabs")
    .getByRole("button", { name, exact: true })
    .click();
};

const serverErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  serverErrors.set(page, errors);
  page.on("response", (response) => {
    if (response.status() >= 500) errors.push(new URL(response.url()).pathname);
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:18449"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await page.locator("input[name=email]").fill("admin@example.test");
  await page.locator("input[name=password]").fill("Test only! local 390");
  await click(page, "Anmelden");
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
  await click(page, "Verwaltung");
});

test.afterEach(async ({ page }) => {
  expect(serverErrors.get(page)).toEqual([]);
});

test("Only display the invitation secret once and revoke from the separate metadata list", async ({
  page,
}) => {
  await tab(page, "Konten");
  await click(page, "Einladen");
  const panel = page.getByRole("dialog");
  const email = "invite-only@example.test";
  await panel.getByLabel("E-Mail-Adresse").fill(email);
  await click(page, "Einmalcode erstellen");
  const value = await panel.locator("code").innerText();
  expect(value.length).toBeGreaterThan(24);
  await page.keyboard.press("Escape");
  await click(page, "Offene Einmalcodes");
  await expect(panel).toContainText(email);
  await expect(panel).not.toContainText(value);
  page.once("dialog", (dialog) => dialog.accept());
  await click(page, "Widerrufen · " + email);
  await expect(panel).not.toContainText(email);
  const rows = await (await page.request.get("/api/admin/tickets")).json();
  expect(rows.items.some((x: { email: string }) => x.email === email)).toBe(
    false,
  );
  expect(JSON.stringify(rows)).not.toContain(value);
});

test("Reject a policy update if retention changed during the final request", async ({
  page,
}) => {
  await tab(page, "Richtlinien");
  const trash = page.locator('[data-setting="trash"]');
  await trash.fill("35");
  await page.route("**/api/admin/settings", async (route) => {
    expect(route.request().headers()["if-match"]).toMatch(/^".+"$/);
    const changed = await page.request.patch("/api/admin/settings", {
      headers: { "X-Chatbob": "1" },
      data: { retention: { trash: 14 } },
    });
    expect(changed.ok()).toBe(true);
    await route.continue();
  });
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().endsWith("/api/admin/settings"),
  );
  await click(page, "Speichern");
  expect((await response).status()).toBe(412);
  await expect(page.getByText(/Richtlinien inzwischen geändert/)).toBeVisible();
  expect((await state(page)).retention.trash).toBe(14);
  await click(page, "Verwerfen");
  await expect(trash).toHaveValue("14");
});

test("Role and method filters also work on small screens", async ({ page }) => {
  await tab(page, "Konten");
  await page.setViewportSize({ width: 360, height: 780 });
  const accounts = page.locator(".entry .entryName");
  await page
    .getByRole("combobox", { name: "Rolle", exact: true })
    .selectOption("user");
  await expect(accounts.filter({ hasText: "Mira" })).toHaveCount(1);
  await expect(accounts.filter({ hasText: "Ada" })).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Anmeldung", exact: true })
    .selectOption("sso");
  await expect(accounts.filter({ hasText: "Mira" })).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Anmeldung", exact: true })
    .selectOption("local");
  await expect(accounts.filter({ hasText: "Mira" })).toHaveCount(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

test("Account preview cannot overwrite a concurrent group change", async ({
  page,
}) => {
  await tab(page, "Konten");
  const user = page.getByRole("button", { name: /^Sven/ });
  await user.click();
  const panel = page.getByRole("dialog");
  await click(page, "Vorschau");
  await expect(panel).toContainText("Vorschau der Gruppenrechte");
  const before = await state(page);
  const external = await page.request.post("/api/admin/groups", {
    headers: { "X-Chatbob": "1" },
    data: { name: "Sekretariat", rights: ["office"] },
  });
  expect(external.ok()).toBe(true);
  const reply = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().includes("/api/admin/accounts/"),
  );
  await click(page, "Speichern");
  expect((await reply).status()).toBe(409);
  await expect(panel.getByRole("alert")).toContainText(
    "Rechte oder Konten wurden geändert",
  );
  await expect(panel.getByRole("button", { name: "Speichern" })).toBeDisabled();
  const after = await state(page);
  expect(after.users.find((u: { name: string }) => u.name === "Sven")).toEqual(
    before.users.find((u: { name: string }) => u.name === "Sven"),
  );
  await page.keyboard.press("Escape");
  await user.click();
  await click(page, "Vorschau");
  await click(page, "Speichern");
  await expect(panel).toHaveCount(0);
});

test("Statistics show wait and measured amounts and export no lookup text or personal identifiers", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await tab(page, "Zustand");
  const content = page.locator(".ops");
  await expect(content).toContainText("Warteschlange für ausgehende Anfragen");
  await expect(content).toContainText("Auftragsplätze je Verbindung");
  await expect(content).toContainText("Integrierte Websuche");
  await expect(
    content.getByRole("row", { name: /Vorlauf inkl/ }),
  ).toContainText("30 ms");
  await click(page, "Lokale Dienste prüfen");
  await expect(content.getByRole("status")).toContainText("Zuletzt geprüft");
  await tab(page, "Verbrauch");
  const select = content.getByRole("combobox", { name: "Zusammenfassen nach" });
  await select.selectOption("group");
  await expect(content).toContainText(
    "Gruppensummen können sich überschneiden",
  );
  await expect(
    content.getByRole("row", { name: /Redaktion/ }).first(),
  ).toContainText("123 / 0");
  await select.selectOption("account");
  await expect(
    content.getByRole("row", { name: /Mira · Mira@example.test/i }),
  ).toContainText("2,5 EUR");
  await page.setViewportSize({ width: 360, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await tab(page, "Audit");
  await content
    .getByRole("searchbox")
    .fill("Niemals übertragen · ABCDEF012345");
  await expect(content.getByRole("status")).toContainText("Zeitüberschreitung");
  await expect(content.getByRole("row", { name: /job.error/ })).toHaveCount(1);
  const pending = page.waitForEvent("download");
  await click(page, "Diagnose");
  const download = await pending;
  expect(download.suggestedFilename()).toBe("chatbob-diagnostics.json");
  const body = await readFile(await download.path(), "utf8");
  expect(JSON.parse(body).incident.category).toBe("timeout");
  expect(body).not.toMatch(
    /Mira|example.test|abcdef012345|Niemals|Gruppe Intern|interner Testinhalt|[0-9a-f]{32}/i,
  );
  expect(
    requests.some((r) => r.includes("Niemals") || r.endsWith("/unused")),
  ).toBe(false);
  await content.getByRole("searchbox").fill("fedcba654321");
  await expect(content.getByRole("status")).toContainText(
    "Kein passendes Ereignis",
  );
});

test("Preview the same cleanup cutoff, cancel before changing retention and export only my activity", async ({
  page,
}) => {
  await tab(page, "Richtlinien");
  await page.locator('[data-setting="drafts"]').fill("1");
  await expect(page.locator('[data-setting="indexes"]')).toHaveValue("0");
  await click(page, "Löschvorschau aktualisieren");
  await expect(page.getByRole("row", { name: /Entwürfe/ })).toContainText("+1");
  expect((await state(page)).retention.drafts).toBeUndefined();
  const cancelled = page.waitForEvent("dialog");
  const save = click(page, "Speichern");
  const dialog = await cancelled;
  expect(dialog.message()).toMatch(/1 zusätzliche/);
  await dialog.dismiss();
  await save;
  expect((await state(page)).retention.drafts).toBeUndefined();
  await page.locator('[data-setting="indexes"]').fill("14");
  await expect(page.getByRole("row", { name: /Entwürfe/ })).toHaveCount(0);
  page.once("dialog", (d) => d.accept());
  const patch = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().endsWith("/api/admin/settings"),
  );
  await click(page, "Speichern");
  expect((await patch).ok()).toBe(true);
  expect((await state(page)).retention).toMatchObject({
    drafts: 1,
    indexes: 14,
  });
  await page.locator(".sidebar .profile").click();
  await page
    .getByRole("menuitem", { name: "Einstellungen", exact: true })
    .click();
  await tab(page, "Datenschutz");
  const activity = "Meine Aktivität exportieren";
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/profile/activity")) posts.push(r.method());
  });
  page.once("dialog", (d) => d.dismiss());
  await click(page, activity);
  expect(posts).toEqual([]);
  page.once("dialog", (d) => d.accept());
  const received = page.waitForEvent("download");
  await click(page, activity);
  const file = await received;
  expect(file.suggestedFilename()).toBe("Chatbob-activity.json");
  const content = await readFile(await file.path(), "utf8");
  expect(JSON.parse(content).format).toBe("chatbob-activity/1");
  expect(JSON.parse(content).usage).toEqual([]);
  expect(content).not.toMatch(
    /Interner Testinhalt|Mira|Gruppe Intern|example.test/i,
  );
  expect(posts).toEqual(["POST"]);
});

test("Model grant path, local classification and a reversible membership preview", async ({
  page,
}) => {
  await tab(page, "Konten");
  await page.getByRole("button", { name: /^Mira/ }).click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("Gruppe Intern · Lokal");
  await panel
    .locator(".rights summary")
    .filter({ hasText: "Redaktion" })
    .click();
  await expect(
    panel.getByText("Modell · Gruppe Redaktion", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("Verbindung · Arbeitsbereich", { exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("checkbox", { name: "Redaktion", exact: true })
    .uncheck();
  await click(page, "Vorschau");
  await expect(panel.getByRole("status")).toContainText("Entfällt");
  await expect(panel.getByRole("status")).toContainText("Websuche");
  await expect(panel.getByRole("status")).toContainText("Gruppe Intern");
  await page.keyboard.press("Escape");
  expect(
    (await state(page)).users.find((u: { name: string }) => u.name === "Mira")
      .effective.models.length,
  ).toBe(1);
});

test("Group deletion shows actual impact, cancels cleanly and only applies after confirmation", async ({
  page,
}) => {
  await tab(page, "Gruppen");
  await click(page, "Gruppe bearbeiten Redaktion");
  const panel = page.getByRole("dialog");
  await click(page, "Löschen");
  await expect(panel).toContainText("Mitgliedschaften · 1");
  await expect(panel).toContainText("Einladungen · 1");
  await expect(panel).toContainText("Freigaben · 1");
  await expect(panel).toContainText("Gruppe Intern → ohne Gruppenmodell");
  await click(page, "Abbrechen");
  await expect(
    panel.getByRole("button", { name: "Auswirkungen prüfen" }),
  ).toBeVisible();
  expect(
    (await state(page)).groups.map((g: { name: string }) => g.name),
  ).toContain("Redaktion");
  await click(page, "Löschen");
  page.once("dialog", (dialog) => dialog.accept());
  await click(page, "Gruppe endgültig löschen");
  await expect(panel).toHaveCount(0);
  const after = await state(page);
  expect(after.groups.map((g: { name: string }) => g.name)).not.toContain(
    "Redaktion",
  );
  expect(
    after.users.find((u: { name: string }) => u.name === "Mira").effective
      .models,
  ).toEqual([]);
});

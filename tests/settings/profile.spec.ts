import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const click = (page: Page, name: string) => button(page, name).click();
const setting = (page: Page, id: string) =>
  page.locator('[data-setting="' + id + '"]');
const value = (page: Page, id: string) =>
  setting(page, id).locator("input,textarea,select");
async function open(page: Page, name: string) {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:18448"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await page.locator("input[name=email]").fill(name + "@example.test");
  await page.locator("input[name=password]").fill("Test only! local 390");
  await click(page, "Anmelden");
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
  if (name === "admin") {
    await click(page, "Verwaltung");
    return;
  }
  await page.locator(".sidebar .profile").click();
  await page
    .getByRole("menuitem", { name: "Einstellungen", exact: true })
    .click();
  await expect(value(page, "name")).toHaveValue(name);
}
async function submit(page: Page, path = "profile") {
  const response = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().endsWith("/api/" + path),
  );
  await click(page, "Speichern");
  const saved = await response;
  expect(saved.ok()).toBe(true);
  await expect(
    page.getByRole("status").filter({ hasText: /gespeichert|saved/i }),
  ).toBeVisible();
  return saved.request().postDataJSON();
}
async function jump(page: Page, term: string) {
  await click(page, "Einstellungen suchen");
  const search = page.getByRole("dialog").getByRole("searchbox");
  await search.fill(term);
  await search.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
const prefs = async (page: Page) =>
  (await (await page.request.get("/api/boot")).json()).user.prefs;
async function audit(page: Page) {
  const report = await new AxeBuilder({ page })
    .include(".page")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
}
test("profile search, personal edits and only changed properties", async ({
  page,
}) => {
  await open(page, "Mira");
  await audit(page);
  await value(page, "theme").selectOption("light");
  await jump(page, "wochenbeginn");
  await expect(value(page, "startOfWeek")).toBeFocused();
  await value(page, "startOfWeek").selectOption("sunday");
  await jump(page, "antwortsprache");
  await expect(value(page, "answerLanguage")).toBeFocused();
  await expect(page.locator(".pendingSettings")).toContainText("Profil");
  await page
    .locator(".pendingSettings")
    .getByRole("button", { name: "Profil" })
    .click();
  await expect(value(page, "theme")).toHaveValue("light");
  expect(await submit(page)).toEqual({
    theme: "light",
    startOfWeek: "sunday",
    expected: { theme: "dark", startOfWeek: null },
  });
  const profile = await prefs(page);
  expect(profile.instructions).toBe("Kurze Absätze.");
  expect(profile.memoryMode).toBe("explicit");
  expect(profile.ctrlEnter).toBe(true);
});
test("profile defaults, browser timezone, discarded edits and model origin", async ({
  page,
}) => {
  await open(page, "Lena");
  await click(page, "Standardwerte einsetzen");
  await expect(value(page, "zone")).toHaveValue("");
  await expect(value(page, "zone")).toContainText("Europe/Berlin");
  await expect(value(page, "theme")).toHaveValue("system");
  await click(page, "Verwerfen");
  await expect(value(page, "zone")).toHaveValue("UTC");
  await click(page, "Standardwerte einsetzen");
  const changes = await submit(page);
  expect(changes.reset.sort()).toEqual([
    "ctrlEnter",
    "greet",
    "theme",
    "units",
    "zone",
  ]);
  expect((await prefs(page)).units).toBeUndefined();
  await expect(value(page, "units")).toHaveValue("");
  await click(page, "Antworten");
  await audit(page);
  await expect(page.locator(".settingsTarget")).toContainText("Kompakt");
  await click(page, "Vorgabe wiederherstellen · Standardmodell");
  await expect(setting(page, "model")).toContainText("Geerbt von Redaktion");
  await expect(page.locator(".settingsTarget")).toContainText("Werkstatt");
  expect((await submit(page)).reset).toEqual(["model"]);
  const profile = await prefs(page);
  expect(profile.model).toBeUndefined();
  expect(profile.instructions).toBe("Kurze Absätze.");
  await page.reload();
  await expect(page.locator(".modelChoose")).toContainText("Werkstatt");
});
test("narrow settings, locked search and delivery access without a provider", async ({
  page,
}) => {
  await open(page, "Emil");
  await page.setViewportSize({ width: 360, height: 800 });
  await jump(page, "websuche");
  await expect(value(page, "web")).toBeDisabled();
  await expect(setting(page, "web")).toContainText("Gesperrt");
  await expect(page.locator(".page")).toBeVisible();
  expect(
    await page
      .locator(".pageBody")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await jump(page, "zustellwege");
  await expect(button(page, "Zustellwege")).toBeFocused();
  await click(page, "Zustellwege");
  await expect(page.getByRole("dialog")).toContainText("Browser-Push");
  await page.keyboard.press("Escape");
  await click(page, "Einstellungen suchen");
  const query = page.getByRole("dialog").getByRole("searchbox");
  await query.fill("API-Schlüssel");
  await expect(page.getByRole("dialog")).toContainText("Keine passende");
  await query.fill("Kurze Absätze");
  await expect(page.getByRole("dialog")).toContainText("Keine passende");
});
test("avoids overwriting a concurrent edit and preserves the user's draft", async ({
  page,
}) => {
  await open(page, "Ida");
  await value(page, "theme").selectOption("light");
  const other = await page.request.patch("/api/profile", {
    headers: { "X-Chatbob": "1" },
    data: { theme: "system" },
  });
  expect(other.ok()).toBe(true);
  await click(page, "Speichern");
  await expect(page.locator(".settingsForm").getByRole("alert")).toContainText(
    "inzwischen geändert",
  );
  await expect(value(page, "theme")).toHaveValue("light");
  await click(page, "Verwerfen");
  await expect(value(page, "theme")).toHaveValue("system");
});
test("web defaults need confirmation and never start a search on save", async ({
  page,
}) => {
  await open(page, "Ines");
  const requests: string[] = [];
  page.on("request", (r) => {
    if (
      /\/api\/(plan|send|search|profile)$/.test(r.url()) &&
      r.method() !== "GET"
    )
      requests.push(r.url());
  });
  await jump(page, "Websuche");
  await value(page, "web").selectOption("always");
  let prompt = "";
  page.once("dialog", async (dialog) => {
    prompt = dialog.message();
    await dialog.dismiss();
  });
  await click(page, "Speichern");
  expect(prompt).toContain("externe Dienste");
  expect(requests).toEqual([]);
  expect((await prefs(page)).web).toBeUndefined();
  page.once("dialog", async (dialog) => {
    await dialog.accept();
  });
  expect(await submit(page)).toEqual({
    web: "always",
    expected: { web: null },
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatch(/\/api\/profile$/);
});
test("keyboard and English labels, no microphone activation", async ({
  page,
}) => {
  await open(page, "Klaus");
  await value(page, "lang").selectOption("en");
  await submit(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await click(page, "Search settings");
  await page.getByRole("searchbox").fill("speech recognition");
  await page.getByRole("searchbox").press("Enter");
  await expect(value(page, "speechLang")).toBeFocused();
  await expect(value(page, "voicePreview")).not.toBeChecked();
  await expect(value(page, "voiceReview")).not.toBeChecked();
  await click(page, "Search settings");
  await page.getByRole("searchbox").fill("review transcript");
  await page.getByRole("searchbox").press("Enter");
  const review = value(page, "voiceReview");
  await expect(review).toBeFocused();
  await review.press("Space");
  await expect(review).toBeChecked();
  const update = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().endsWith("/api/profile"),
  );
  await click(page, "Save");
  expect((await update).ok()).toBe(true);
  expect((await prefs(page)).voiceReview).toBe(true);
  await expect(value(page, "voicePreview")).not.toBeChecked();
  const status = await page.evaluate(
    async () =>
      (
        await navigator.permissions.query({
          name: "microphone" as PermissionName,
        })
      ).state,
  );
  expect(status).not.toBe("granted");
});
test("admin navigation, minimal policy changes and restoration preview", async ({
  page,
}) => {
  await open(page, "admin");
  await jump(page, "papierkorb");
  const trash = setting(page, "trash");
  await expect(trash).toBeFocused();
  await trash.fill("35");
  expect(await submit(page, "admin/settings")).toEqual({
    retention: { trash: 35 },
  });
  await click(page, "Standardwerte einsetzen");
  await expect(trash).toHaveValue("30");
  await click(page, "Verwerfen");
  await expect(trash).toHaveValue("35");
  await jump(page, "Vererbung");
  await click(page, "Gruppe bearbeiten Redaktion");
  const panel = page.getByRole("dialog");
  await panel
    .getByRole("combobox", { name: /Standardmodell/ })
    .selectOption("inherit");
  await click(page, "Auswirkungen prüfen");
  await expect(panel).toContainText("Werkstatt → ohne Gruppenmodell");
  await page.keyboard.press("Escape");
});

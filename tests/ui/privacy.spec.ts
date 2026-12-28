import { test, expect, type Page } from "@playwright/test";
import { login } from "./support";
import AxeBuilder from "@axe-core/playwright";
import { writeFileSync } from "node:fs";

const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
async function prefs(p: Page) {
  await p.locator(".sidebar .profile").click();
  await p.getByRole("menuitem", { name: "Einstellungen" }).click();
  await click(p, "Gedächtnis");
}
test("T17 · memory offer, automatic save, correction, disabled context, forget", async ({
  page: p,
}) => {
  test.setTimeout(50000);
  await login(p, "Lena");
  await prefs(p);
  const mode = p.getByLabel("Neue Erinnerungen", { exact: false });
  const req = p.waitForResponse(
    (r) => r.url().endsWith("/api/profile") && r.request().method() === "PATCH",
  );
  await mode.selectOption("auto");
  expect((await req).ok()).toBe(true);
  await expect(
    p.getByText("Nur eindeutige Sätze", { exact: false }),
  ).toBeVisible();
  await click(p, "Neuer Chat");
  const input = p.getByLabel("Nachricht", { exact: true });
  const send = async (t: string) => {
    await input.fill(t);
    await input.press("Enter");
    await expect(p.locator(".reply .prose").last()).toContainText(
      "Arbeitsmappe",
    );
  };
  await send("Ich bevorzuge kurze Antworten.");
  await expect(p.getByText("Persönliche Präferenz gespeichert")).toBeVisible();
  await click(p, "Neuer Chat");
  await send("Bitte antworte ausführlich.");
  await expect(
    p.getByText("Als persönliche Präferenz übernehmen?"),
  ).toBeVisible();
  await click(p, "Prüfen");
  await expect(p.getByRole("dialog")).toContainText("Ersetzt");
  await p
    .getByRole("dialog")
    .getByRole("button", { name: "Speichern", exact: true })
    .click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await click(p, "Neuer Chat");
  await click(p, "Anhänge und Werkzeuge");
  await click(p, "Modellparameter");
  await p
    .getByRole("checkbox", { name: /Ohne persönliche Anweisungen/ })
    .check();
  await click(p, "Für diesen Chat übernehmen");
  await expect(p.getByText("Ohne Personalisierung")).toBeVisible();
  const call = p.waitForResponse((r) => r.url().endsWith("/api/plan"));
  await send("Kalkulation prüfen");
  const plan = await (await call).json();
  expect(plan.context).toEqual([]);
  await p.reload();
  await expect(p.getByText("Ohne Personalisierung")).toBeVisible();
  await prefs(p);
  await expect(
    p.locator(".entryName").getByText("Bitte antworte ausführlich."),
  ).toBeVisible();
  await click(p, "Vergessen");
  await click(p, "Jetzt vergessen");
  await expect(p.getByText("Noch keine Einträge")).toBeVisible();
  await mode.selectOption("off");
  await expect(mode).toHaveValue("off");
});

test("T18 · temporary branch stays out of the address and excludes profile recall", async ({
  page: p,
}) => {
  await login(p);
  await click(p, "Temporärer Chat");
  const input = p.getByLabel("Nachricht", { exact: true });
  const call = p.waitForResponse((r) => r.url().endsWith("/api/plan"));
  await input.fill("Vorübergehend722");
  await input.press("Enter");
  await expect(p.locator(".reply .prose")).toContainText("Arbeitsmappe");
  expect((await (await call).json()).context).toEqual([]);
  expect(p.url().includes("#chat/")).toBe(false);
  await p.reload();
  await expect(input).toBeVisible();
  await expect(p.locator("body")).not.toContainText("Vorübergehend722");
});

test("T26 · a11y • admin, permissions, memory, mobile navigation", async ({
  page: p,
}) => {
  test.setTimeout(60000);
  const results: Record<string, unknown> = {};
  async function audit(name: string) {
    const report = await new AxeBuilder({ page: p })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    const violations = report.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      count: v.nodes.length,
      examples: v.nodes.slice(0, 4).map((n) => n.target),
    }));
    results[name] = violations;
    expect.soft(violations, name).toEqual([]);
  }
  await login(p);
  await click(p, "Verwaltung");
  await expect(p.getByText("Redaktion", { exact: true })).toBeVisible();
  await audit("connections");
  await click(p, "Gruppen");
  await click(p, "Gruppe bearbeiten Lokal");
  await expect(p.getByRole("dialog")).toBeVisible();
  await audit("permissions");
  await p.keyboard.press("Escape");
  await prefs(p);
  await expect(p.getByText("Beträge in Euro", { exact: false })).toBeVisible();
  await audit("memory");
  await p.setViewportSize({ width: 360, height: 800 });
  await click(p, "Navigation öffnen");
  await expect(p.locator(".sidebar")).toBeVisible();
  await audit("drawer");
  await p.keyboard.press("Escape");
  await expect(p.locator(".sidebar")).toHaveCount(0);
  writeFileSync(".local/axe-more.json", JSON.stringify(results, null, 2));
});

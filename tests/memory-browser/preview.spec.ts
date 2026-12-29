import { test, expect } from "@playwright/test";
import { login } from "../ui/support";
import AxeBuilder from "@axe-core/playwright";
test("T17 · lokale Gedächtnisprobe ohne Chat oder Speicherung", async ({
  page,
}) => {
  await login(page, "Emma");
  const headers = { "X-Chatbob": "1" };
  const init = await page.request.put("/api/memory/new", {
    headers,
    data: { text: "Ich nutze Unraid.", local: true },
  });
  expect(init.ok()).toBe(true);
  const used = await (
    await page.request.get("/api/memory", { headers })
  ).json();
  const unexpected: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (r.method() !== "GET" && !url.pathname.endsWith("/api/memory/preview"))
      unexpected.push(url.pathname);
  });
  await page.locator(".sidebar .profile").click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  await page.getByRole("button", { name: "Gedächtnis", exact: true }).click();
  await page.getByText("Was würde Chatbob verwenden?", { exact: true }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  const sample = page.getByLabel("Beispielnachricht");
  const action = page.getByRole("button", { name: "Beispiel prüfen" });
  const result = page.locator(".memoryResult");
  await sample.fill("Wie installiere ich einen Server?");
  await action.click();
  await expect(result).toContainText("0 passende");
  await page.getByLabel("Lokalen Chat simulieren").check();
  await expect(result).toHaveCount(0);
  await action.click();
  await expect(result).toContainText("Ich nutze Unraid.");
  await expect(result).toContainText("Passt zum Thema");
  await sample.fill("Ich mag knappe Antworten.");
  await action.click();
  await expect(result).toContainText("würde sich diesen Satz merken");
  await expect(result).toContainText("Ich bevorzuge kurze Antworten.");
  const audit = await new AxeBuilder({ page })
    .include(".memoryPreview")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
  expect(
    await page
      .locator(".memoryPreview")
      .evaluate((el) => el.clientWidth >= el.scrollWidth - 1),
  ).toBe(true);
  await page.getByText("Was würde Chatbob verwenden?", { exact: true }).click();
  await expect(sample).toHaveValue("");
  expect(
    await (await page.request.get("/api/memory", { headers })).json(),
  ).toEqual(used);
  expect(unexpected).toEqual([]);
});

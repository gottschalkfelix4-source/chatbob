import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";

const testSessions = new Map<
  string,
  Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>>
>();
export async function login(p: Page, name = "admin") {
  const saved = testSessions.get(name);
  if (saved) await p.context().addCookies(saved);
  await p.goto("./");
  await p
    .locator("input[name=email]")
    .or(p.locator(".modelChoose"))
    .first()
    .waitFor();
  if (await p.locator("input[name=email]").isVisible()) {
    await p.locator("input[name=email]").fill(name + "@example.test");
    await p.locator("input[name=password]").fill("Test only! local 390");
    await p.getByRole("button", { name: "Anmelden", exact: true }).click();
  }
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeVisible();
  testSessions.set(name, await p.context().cookies());
  await expect(p.locator(".modelChoose")).toContainText(
    name === "admin" ? "Werkstatt" : "Kompakt",
  );
}
export async function shot(p: Page, name: string) {
  const key = p.viewportSize()!.width < 600 ? "mobile" : "desktop";
  mkdirSync("docs/screens/" + key, { recursive: true });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({
    path: "docs/screens/" + key + "/" + name + ".png",
    animations: "disabled",
  });
}

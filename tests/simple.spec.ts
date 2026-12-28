import { test, expect } from "@playwright/test";
import { login, shot } from "./ui/support";
for (const width of [1600, 360])
  test(
    "Direct text, smooth display and stop at " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height: width > 500 ? 910 : 800 });
      p.on("console", (m) => {
        if (m.type() === "error") console.log(m.text().slice(0, 320));
      });
      await login(p);
      const input = p.getByLabel("Nachricht", { exact: true });
      await expect(p.locator("html")).toHaveAttribute("data-theme", "dark");
      await p.mouse.move(width - 2, 100);
      await shot(p, "start-dark");
      const menu = p.getByRole("button", { name: "Anhänge und Werkzeuge" });
      await menu.click();
      await expect(p.locator(".plusPopup")).toBeVisible();
      await shot(p, "plus-dark");
      await p.keyboard.press("Escape");
      await input.fill("2+3");
      await expect(p.locator(".targetLine")).toContainText("Extern");
      await input.press("Enter");
      await expect(p.locator(".reply .prose")).toContainText("5");
      await expect(p.locator(".transfer")).toHaveCount(0);
      await input.fill("Bitte eine lange Antwort zum Kostenvergleich.");
      const lengths: number[] = [];
      await p.evaluate(() => {
        (window as any).sizes = [];
        new MutationObserver(() => {
          const n =
            document.querySelectorAll(".reply .prose")[1]?.textContent?.length;
          if (n) (window as any).sizes.push(n);
        }).observe(document.body, {
          subtree: true,
          characterData: true,
          childList: true,
        });
      });
      await input.press("Enter");
      await expect(p.locator(".reply .prose").last()).toContainText(
        "Abschnitt 4.",
      );
      await shot(p, "response-dark");
      lengths.push(...(await p.evaluate(() => (window as any).sizes)));
      expect(new Set(lengths).size).toBeGreaterThan(7);
      await p.getByRole("button", { name: "Stoppen", exact: true }).click();
      await expect(p.locator(".reply").last()).toContainText("Gestoppt");
      await expect(p.getByRole("dialog")).toHaveCount(0);
      await expect(p.locator(".transfer")).toHaveCount(0);
      await expect
        .poll(() => p.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    },
  );

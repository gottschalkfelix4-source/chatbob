import {
  test,
  expect,
  chromium,
  firefox,
  webkit,
  type Page,
} from "@playwright/test";
import { login, shot } from "./support";
import { writeFileSync, mkdirSync } from "node:fs";

async function fits(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const overflow = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        ".docHead button,.chatHead button,.composeTools button,.docFoot button",
      ),
    )
      .filter((b) => {
        const rect = b.getBoundingClientRect();
        return (
          rect.width > 0 &&
          (rect.left < -1 ||
            rect.right > innerWidth + 1 ||
            rect.bottom > innerHeight + 1)
        );
      })
      .map((b) => b.ariaLabel || b.textContent),
  );
  expect(overflow).toEqual([]);
}

for (const engine of [chromium, firefox, webkit]) {
  test(
    "T26 · " + engine.name() + " · chat, keyboard, touch and spreadsheet",
    async ({ baseURL }) => {
      test.setTimeout(100000);
      const browser = await engine.launch();
      const errors: string[] = [];
      const sizes = [
        [1366, 768],
        [768, 1024],
        [1920, 1080],
        [683, 384],
        [360, 800],
      ];
      const version = browser.version();
      try {
        const p = await browser.newPage({
          baseURL,
          locale: "de-DE",
          timezoneId: "Europe/Berlin",
          hasTouch: true,
          viewport: { width: 1366, height: 768 },
        });
        p.on("pageerror", (err) => errors.push(err.message));
        await login(p);
        const input = p.getByRole("textbox", {
          name: "Nachricht",
          exact: true,
        });
        for (const [width, height] of sizes) {
          await p.setViewportSize({ width, height });
          await fits(p);
          await p.locator(".modelChoose").focus();
          await p.keyboard.press("Enter");
          await expect(p.getByRole("dialog")).toBeVisible();
          await p.keyboard.press("Tab");
          await expect
            .poll(() =>
              p.evaluate(
                () => !!document.activeElement?.closest("[role=dialog]"),
              ),
            )
            .toBe(true);
          await p.keyboard.press("Escape");
          await expect(p.getByRole("dialog")).toHaveCount(0);
          await p.keyboard.press("Control+k");
          await expect(p.getByRole("dialog")).toBeVisible();
          await p.keyboard.press("Escape");
        }
        await input.tap();
        await input.fill("Bitte eine lange Antwort zum Kostenvergleich.");
        await input.press("Enter");
        await expect(p.locator(".reply .prose")).toContainText("Abschnitt 3.");
        if (engine === chromium) await shot(p, "streaming");
        await p.getByRole("button", { name: "Stoppen", exact: true }).tap();
        await expect(p.locator(".reply")).toContainText("Gestoppt");
        await p.reload();
        await expect(p.locator(".reply")).toContainText("Gestoppt");
        await p.keyboard.press("Control+Shift+o");
        await p
          .getByRole("button", { name: "Dokument erstellen", exact: true })
          .tap();
        await p.getByRole("dialog").locator("select").selectOption("xlsx");
        await p.getByText("Beispiel „Kosten.xlsx“", { exact: false }).tap();
        await p.getByRole("button", { name: "Erstellen und öffnen" }).tap();
        await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
        await fits(p);
        await p.locator('[data-cell="C3"]').tap();
        await p.keyboard.press("F2");
        await p.getByLabel("Zellwert").fill("165");
        await p.getByLabel("Zellwert").press("Enter");
        await expect(p.locator('[data-cell="D5"]')).toContainText("3.360");
        await p.getByRole("button", { name: "Verwerfen", exact: true }).tap();
        await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
        await p.getByRole("button", { name: "Datei schließen" }).tap();
        await expect(input).toBeVisible();
        await p.setViewportSize({ width: 360, height: 430 });
        await input.tap();
        await input.fill("2+3");
        await fits(p);
        await input.press("Enter");
        await expect(p.locator(".reply .prose")).toContainText("5");
        await p.setViewportSize({ width: 683, height: 384 });
        await fits(p);
        await p
          .getByRole("button", { name: "Sprachchat", exact: true })
          .click();
        await expect(p.locator(".voiceBox .issue")).toBeVisible();
        await p
          .locator(".voiceBox")
          .getByRole("button", { name: "Schließen" })
          .click();
        expect(errors).toEqual([]);
        mkdirSync("docs/compatibility", { recursive: true });
        writeFileSync(
          "docs/compatibility/" + engine.name() + ".json",
          JSON.stringify(
            {
              engine: engine.name(),
              version,
              sizes,
              keyboardViewport: [360, 430],
              touchEmulation: true,
              stoppedAfterReload: true,
              spreadsheet: "3300 → 3360 → 3300",
              pageErrors: errors,
            },
            null,
            2,
          ) + "\n",
        );
      } finally {
        await browser.close();
      }
    },
  );
}

import { chromium, expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { login } from "../ui/support";

test("T26 real 200% browser zoom, focus, chat, sheet and administration", async ({
  baseURL,
}, info) => {
  test.setTimeout(50000);
  const extension = resolve("tests/zoom/extension");
  const browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: null,
    baseURL,
    locale: "de-DE",
    args: [
      "--window-size=1440,900",
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  const errors: string[] = [];
  const page = browser.pages()[0];
  const inspector = await browser.newCDPSession(page);
  page.setDefaultTimeout(7500);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  async function fit(label: string) {
    await page.evaluate(() => document.fonts.ready);
    const report = await page.evaluate(() => {
      const clipped = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".modelChoose, .composer textarea, .composeTools button, .docHead button, .chatHead button, .effortTrack, [role=dialog]",
        ),
      )
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return (
            el.offsetWidth &&
            (r.left < -1 ||
              r.right > innerWidth + 1 ||
              r.top < -1 ||
              r.bottom > innerHeight + 1)
          );
        })
        .map((el) => el.ariaLabel || el.className);
      return {
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        clipped,
      };
    });
    const png = await inspector.send("Page.captureScreenshot", {
      format: "png",
    });
    writeFileSync(
      info.outputPath(label + ".png"),
      Buffer.from(png.data, "base64"),
    );
    expect.soft(report, label).toEqual({ overflow: false, clipped: [] });
  }
  try {
    page.on("pageerror", (e) => errors.push(e.message));
    const worker =
      browser.serviceWorkers()[0] ||
      (await browser.waitForEvent("serviceworker"));
    await login(page);
    const measure = () =>
      page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
      }));
    const original = await measure();
    const zoom = await worker.evaluate(async () => {
      const tabs = (globalThis as any).chrome.tabs;
      const [tab] = await tabs.query({ active: true, lastFocusedWindow: true });
      await tabs.setZoom(tab.id, 2);
      return tabs.getZoom(tab.id);
    });
    expect(zoom).toBe(2);
    await expect
      .poll(async () => (await measure()).dpr)
      .toBeCloseTo(original.dpr * 2);
    const actual = await measure();
    expect(Math.abs(actual.width * 2 - original.width)).toBeLessThan(3);
    console.log(
      JSON.stringify({
        version: browser.browser()?.version(),
        zoom,
        original,
        actual,
      }),
    );
    await fit("chat");
    const model = page.locator(".modelChoose");
    await model.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await fit("model");
    await page.keyboard.press("Escape");
    await expect(model).toBeFocused();
    const input = page.getByLabel("Nachricht", { exact: true });
    await input.fill("2+3");
    await input.press("Enter");
    await expect(page.locator(".reply .prose")).toContainText("5");
    await fit("reply");
    await page.keyboard.press("Control+Shift+o");
    await btn("Anhänge und Werkzeuge").click();
    await btn("Neues Dokument").click();
    await page.getByRole("dialog").locator("select").selectOption("xlsx");
    await page.getByText("Beispiel „Kosten.xlsx“", { exact: false }).click();
    await btn("Erstellen und öffnen").click();
    await expect(page.locator('[data-cell="D5"]')).toContainText("3.300");
    await fit("sheet");
    await expect(btn("Mit KI bearbeiten")).toBeInViewport();
    await expect(page.locator(".bottomSheet")).toBeInViewport();
    await expect(btn("Tabellenwerkzeuge")).toBeVisible();
    await btn("Tabellenwerkzeuge").click();
    await expect(btn("Fett")).toBeVisible();
    await btn("Tabellenwerkzeuge").click();
    await expect(btn("Fett")).toBeHidden();
    await page.locator('[data-cell="C3"]').click();
    await page.keyboard.press("F2");
    const editor = page.getByLabel("Zellwert");
    await editor.fill("165");
    await editor.press("Enter");
    await expect(page.locator('[data-cell="D5"]')).toContainText("3.360");
    await btn("Verwerfen").click();
    await expect(page.locator('[data-cell="D5"]')).toContainText("3.300");
    await btn("Datei schließen").click();
    const nav = page.getByRole("button", { name: /^Navigation( öffnen)?$/ });
    if (await nav.isVisible()) await nav.click();
    await btn("Verwaltung").click();
    await expect(page.getByText("Redaktion", { exact: true })).toBeVisible();
    await fit("admin");
    await btn("Gruppen").click();
    await btn("Gruppe bearbeiten Lokal").click();
    await expect(
      page.getByText("Funktionsrechte", { exact: true }),
    ).toBeVisible();
    await fit("groups");
    await page.keyboard.press("Escape");
    await expect(btn("Gruppe bearbeiten Lokal")).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});

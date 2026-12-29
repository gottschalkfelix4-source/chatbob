import { test, expect, webkit, type Page } from "@playwright/test";
import { login } from "../ui/support";
import { isolate, button, composer, audit } from "./support";

async function fit(p: Page, selectors: string) {
  const outside = await p.evaluate((selector) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    const clipped = nodes.filter((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        (r.left < -1 ||
          r.right > innerWidth + 1 ||
          r.top < -1 ||
          r.bottom > innerHeight + 1)
      );
    });
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      clipped: clipped.map((el) => el.ariaLabel || el.className),
    };
  }, selectors);
  expect.soft(outside, selectors).toEqual({ overflow: false, clipped: [] });
}

test("T26 · Mobil · Fokus bleibt in Navigation, Suchdialog kehrt zurück", async ({
  page: p,
}) => {
  await isolate(p);
  await p.setViewportSize({ width: 320, height: 320 });
  await login(p);
  const keys = (k: string) => p.keyboard.press(k);
  const nav = button(p, "Navigation öffnen");
  await nav.press("Enter");
  await expect(button(p, "Navigation schließen")).toBeFocused();
  await keys("Shift+Tab");
  await expect(button(p, "Suchen")).toBeFocused();
  await keys("Shift+Tab");
  await expect(p.locator(".wordmark")).toBeFocused();
  await keys("Shift+Tab");
  const bell = p.getByRole("button", { name: /^Benachrichtigungen/ });
  await expect(bell).toBeFocused();
  await expect(bell).toBeInViewport();
  await keys("Tab");
  await expect(p.locator(".wordmark")).toBeFocused();
  await keys("Tab");
  await keys("Enter");
  await expect(p.getByRole("dialog")).toBeVisible();
  await keys("Escape");
  await expect(nav).toBeFocused();
  await nav.press("Enter");
  await p.setViewportSize({ width: 1024, height: 540 });
  await expect(p.getByRole("main")).not.toHaveAttribute("inert", "");
  await p.setViewportSize({ width: 320, height: 320 });
  await expect(nav).toBeVisible();
  await expect(p.locator(".sidebar")).toHaveCount(0);
});

test("T26 · WebKit mobil · Touch, knappe Höhe, Sprache, Aufgaben, Verwaltung", async ({
  baseURL,
}) => {
  const browser = await webkit.launch();
  try {
    const ctx = await browser.newContext({
      baseURL,
      locale: "de-DE",
      isMobile: true,
      hasTouch: true,
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
    });
    const p = await ctx.newPage();
    const errors: string[] = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await isolate(p);
    await login(p);
    await composer(p).fill("");
    const nav = button(p, "Navigation öffnen");
    await fit(
      p,
      ".modelChoose,.composer textarea,.composeTools button,.chatHead button",
    );
    await p.locator(".modelChoose").tap();
    await expect(p.getByRole("dialog")).toBeVisible();
    await fit(p, "[role=dialog],.dialogHead > button");
    await audit(p, "Modellwahl · WebKit");
    await p.locator(".modelChoose").tap();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    await button(p, "Sprachchat").tap();
    await expect(p.locator(".voiceBox [role=alert]")).toContainText(
      "Sprachdienst fehlt",
    );
    await fit(
      p,
      ".voiceBox,.voiceBox button,.composer textarea,.composeTools button",
    );
    await audit(p, "Sprachdienst fehlt · WebKit");
    await p.locator(".voiceBox button").first().tap();
    await composer(p).tap();
    await p.setViewportSize({ width: 375, height: 370 });
    await composer(p).fill("2+3");
    await expect(composer(p)).toBeFocused();
    await fit(p, ".composer textarea,.composeTools button,.chatHead button");
    await button(p, "Senden").tap();
    await expect(p.locator(".reply .prose")).toContainText("5");
    await fit(p, ".composer textarea,.composeTools button,.chatHead button");
    await p.setViewportSize({ width: 320, height: 480 });
    for (const name of ["Aufgaben", "Verwaltung"]) {
      await nav.tap();
      await button(p, name).tap();
      await expect(p.locator(".pagebar h1")).toHaveText(name);
      await expect(
        p
          .locator(".pageBody")
          .getByText(
            name === "Aufgaben" ? "Serverkosten prüfen" : "Redaktion",
            { exact: true },
          )
          .first(),
      ).toBeVisible();
      await nav.tap();
      await button(p, "Navigation schließen").tap();
      await expect(nav).toBeFocused();
      await fit(p, ".pagebar button, .pagebar h1");
      await audit(p, name + " · WebKit");
      await p.locator(".pagebar .back").tap();
      await expect(composer(p)).toBeVisible();
    }
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});

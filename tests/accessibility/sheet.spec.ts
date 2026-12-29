import { test, expect, firefox } from "@playwright/test";
import { login } from "../ui/support";
import { isolate, button, composer, audit } from "./support";

test("T26 · Firefox · Tastatur im geteilten Fenster und Tabellenblatt", async ({
  baseURL,
}) => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext({
      baseURL,
      locale: "de-DE",
      viewport: { width: 1440, height: 900 },
    });
    const p = await context.newPage();
    await isolate(p);
    await login(p);
    await button(p, "Anhänge und Werkzeuge").press("Enter");
    await button(p, "Neues Dokument").press("Enter");
    await p.getByRole("dialog").locator("select").selectOption("xlsx");
    await p.getByRole("checkbox", { name: /Beispiel.*Kosten/ }).press("Space");
    await button(p, "Erstellen und öffnen").press("Enter");
    const result = p.locator('[data-cell="D5"]');
    await expect(result).toContainText("3.300");
    const split = p.getByRole("separator", { name: "Aufteilung" });
    await split.press("Home");
    await expect(split).toHaveAttribute("aria-valuetext", "Datei 55 %");
    await split.press("ArrowRight");
    await expect(split).toHaveAttribute("aria-valuetext", "Datei 53 %");
    await split.press("ArrowLeft");
    await expect(split).toHaveAttribute("aria-valuetext", "Datei 55 %");
    await p.locator('[data-cell="C3"]').press("F2");
    const editor = p.getByLabel("Zellwert");
    await expect(editor).toBeFocused();
    await editor.fill("165");
    await editor.press("Enter");
    await expect(result).toContainText("3.360");
    await button(p, "Verwerfen").press("Enter");
    await expect(result).toContainText("3.300");
    await audit(p, "Tabellenblatt · Firefox");
    await button(p, "Datei schließen").press("Enter");
    await p.keyboard.press("Shift+Escape");
    await expect(composer(p)).toBeFocused();
  } finally {
    await browser.close();
  }
});

test("T26 · Erzwungene Systemfarben und sichtbarer Fokus", async ({
  page: p,
}) => {
  await isolate(p);
  await p.emulateMedia({ forcedColors: "active" });
  await login(p);
  await p.keyboard.press("Shift+Escape");
  await expect(composer(p)).toBeFocused();
  const focus = await p.locator(".composer").evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      visible: css.outlineStyle !== "none" && parseFloat(css.outlineWidth) >= 2,
      highContrast: matchMedia("(forced-colors:active)").matches,
    };
  });
  expect(focus).toEqual({ visible: true, highContrast: true });
  await p.keyboard.press("Control+k");
  const dialog = p.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(composer(p)).toBeFocused();
});

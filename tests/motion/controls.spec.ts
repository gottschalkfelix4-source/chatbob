import { test, expect, firefox, webkit, type Page } from "@playwright/test";
import { login } from "../ui/support";

const btn = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function start(p: Page, width: number, height: number) {
  await p.setViewportSize({ width, height });
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await login(p);
  await p.evaluate(() => document.fonts.ready);
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeEditable();
  return errors;
}
async function capture(p: Page, key: string) {
  await expect
    .poll(() =>
      p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    )
    .toBe(true);
  await p.screenshot({
    path: ".local/motion/" + key + ".png",
    animations: "disabled",
  });
}
for (const [width, height] of [
  [2555, 1264],
  [1366, 768],
  [768, 1024],
  [360, 800],
]) {
  test("Eingabe und Regler " + width, async ({ page: p }) => {
    const issues = await start(p, width, height);
    const picker = p.locator(".modelChoose");
    const popup = p.locator(".modelPopup");
    const track = p.locator(".effortTrack");
    const range = p.getByRole("slider", { name: "Denkaufwand" });
    const count: string[] = [];
    p.on("request", (r) => {
      if (/api\/(plan|send)$/.test(r.url())) count.push(r.url());
    });
    await p.mouse.move(2, 2);
    await capture(p, "start-" + width);
    const composer = p.locator(".composer");
    const startBox = (await composer.boundingBox())!;
    expect(startBox.height).toBe(52);
    expect(Math.abs(startBox.y + 26 - height / 2)).toBeLessThan(3);
    expect(startBox.width).toBeLessThanOrEqual(768);
    if (width > 900) {
      expect(startBox.width).toBe(768);
      const top = (await picker.locator(".ellipsis").boundingBox())!.y;
      const level = (await picker.locator("em").boundingBox())!;
      expect(Math.abs(top - level.y)).toBeLessThan(2);
    }
    await picker.hover();
    if (width > 900) {
      await expect(picker.locator(".choiceLabel")).toHaveCSS("opacity", "0");
      await capture(p, "hover-" + width);
    }
    await picker.click();
    await expect(range).toBeFocused();
    await expect(range).toHaveAttribute("aria-valuetext", "Hoch");
    await capture(p, "effort-" + width);
    const geometry = (await popup.boundingBox())!;
    expect(geometry.x).toBeGreaterThan(0);
    expect(geometry.x + geometry.width).toBeLessThan(width);
    expect(geometry.height).toBeLessThanOrEqual(112);
    if (width > 1000) {
      const trigger = (await picker.boundingBox())!;
      expect(
        Math.abs(trigger.x + trigger.width - geometry.x - geometry.width),
      ).toBeLessThan(2);
    }
    await range.press("Home");
    const rect = (await track.boundingBox())!;
    const point = (ratio: number) => rect.x + 14 + ratio * (rect.width - 28);
    await p.mouse.move(point(0), rect.y + 18);
    await p.mouse.down();
    for (const ratio of [0.1, 0.24, 0.31, 0.52, 0.62, 0.75, 0.91, 1, 0.41]) {
      await p.mouse.move(point(ratio), rect.y + 18);
      const thumb = (await p.locator(".effortStops span").boundingBox())!;
      expect(Math.abs(thumb.x + thumb.width / 2 - point(ratio))).toBeLessThan(
        1.6,
      );
      await expect(range).toHaveValue(String(Math.round(ratio * 3)));
    }
    await p.mouse.up();
    await expect(range).toHaveAttribute("aria-valuetext", "Gering");
    await expect(track).not.toHaveAttribute("data-tracking", "true");
    await btn(p, "Aufwand zurücksetzen").click();
    await expect(range).toHaveAttribute("aria-valuetext", "Hoch");
    await range.press("End");
    await expect(range).toHaveAttribute("aria-valuetext", "Maximal");
    await expect(composer).toHaveCSS("height", "52px");
    await p.getByRole("button", { name: /Modell auswählen/ }).click();
    await expect(btn(p, "Standard")).toBeFocused();
    await capture(p, "models-" + width);
    await p.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(picker).toBeFocused();
    await btn(p, "Anhänge und Werkzeuge").click();
    await expect(p.locator(".plusPopup")).toBeVisible();
    await capture(p, "plus-" + width);
    const menu = (await p.locator(".plusPopup").boundingBox())!;
    expect(Math.abs(menu.width - startBox.width)).toBeLessThan(2);
    expect(Math.abs(menu.y - startBox.y - startBox.height - 4)).toBeLessThan(2);
    expect(menu.y + menu.height).toBeLessThanOrEqual(height);
    await p.keyboard.press("Escape");
    await expect(p.locator(".plusPopup")).toHaveCount(0);
    expect(count).toEqual([]);
    expect(issues).toEqual([]);
  });
}

test("Bewegung reduzieren, Tastatur und schnelle Stufenwechsel", async ({
  page: p,
}) => {
  await p.emulateMedia({ reducedMotion: "reduce" });
  const errors = await start(p, 1366, 768);
  await p.locator(".modelChoose").press("Enter");
  const slider = p.getByRole("slider", { name: "Denkaufwand" });
  for (const key of ["Home", "ArrowRight", "ArrowUp", "ArrowLeft", "End"])
    await slider.press(key);
  await expect(slider).toHaveAttribute("aria-valuetext", "Maximal");
  expect(
    await p
      .locator(".modelPopup")
      .evaluate((el) => el.getAnimations({ subtree: true }).length),
  ).toBe(0);
  await p.keyboard.press("Escape");
  const box = p.getByLabel("Nachricht", { exact: true });
  await box.fill("Aufwand prüfen");
  await box.press("Enter");
  await expect(p.locator(".reply .prose")).toContainText("Stufe max");
  expect(errors).toEqual([]);
});

async function longerModel(p: Page) {
  await p.route("**/api/catalog*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const model = json.models.find(
      (m: { name: string }) => m.name === "Werkstatt",
    );
    model.name = "Werkstatt-35B-A3B-Version-12-34-Lang";
    model.effort = ["none", "low", "medium", "high", "xhigh", "max"];
    await route.fulfill({ response, json });
  });
}
test.describe("Berührung", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("Sechs Stufen, Ziehen und Abbrechen per Touch", async ({ page: p }) => {
    await longerModel(p);
    const errors = await start(p, 390, 844);
    const group = p.locator(".modelChoose");
    await group.tap();
    const slider = p.getByRole("slider", { name: "Denkaufwand" });
    await expect(slider).toHaveAttribute("max", "5");
    await capture(p, "touch-six");
    const rect = (await slider.boundingBox())!;
    const client = await p.context().newCDPSession(p);
    async function touch(
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      fraction?: number,
    ) {
      await client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          fraction == null
            ? []
            : [
                {
                  x: rect.x + 14 + (rect.width - 28) * fraction,
                  y: rect.y + 18,
                  id: 2,
                },
              ],
      });
    }
    await touch("touchStart", 0.6);
    await touch("touchMove", 0.8);
    await expect(slider).toHaveAttribute("aria-valuetext", "Sehr hoch");
    await touch("touchCancel");
    await expect(slider).toHaveAttribute("aria-valuetext", "Hoch");
    await touch("touchStart", 0.6);
    for (const f of [0.8, 1, 0.7, 0.4, 0.2, 0.05]) await touch("touchMove", f);
    await touch("touchEnd");
    await expect(slider).toHaveAttribute("aria-valuetext", "Aus");
    await p.touchscreen.tap(rect.x + 14 + 0.4 * (rect.width - 28), rect.y + 18);
    await expect(slider).toHaveAttribute("aria-valuetext", "Mittel");
    await expect(p.locator(".effortTrack")).not.toHaveAttribute(
      "data-tracking",
      "true",
    );
    await expect(p.locator(".composer")).toHaveCSS("height", "52px");
    await capture(p, "touch-six-selected");
    await p.touchscreen.tap(26, 144);
    await expect(slider).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

for (const [width, height] of [
  [360, 800],
  [1366, 768],
  [1920, 1080],
]) {
  test("Zeilenwechsel und Dateimenü " + width, async ({ page: p }) => {
    const issues = await start(p, width, height);
    const composer = p.locator(".composer");
    const field = composer.locator("textarea");
    await field.fill("Eine Frage");
    await expect(btn(p, "Senden")).toBeEnabled();
    await expect(composer).toHaveCSS("height", "52px");
    const line = "Wie stelle ich die Quartalszahlen kurz und klar vor? ";
    await field.fill(line.repeat(4));
    await expect(composer).toHaveClass(/expanded/);
    await expect
      .poll(() =>
        composer.evaluate((el) => el.getAnimations({ subtree: true }).length),
      )
      .toBe(0);
    const before = (await composer.boundingBox())!;
    await btn(p, "Anhänge und Werkzeuge").click();
    const add = p.locator(".plusPopup");
    await expect(add).toBeVisible();
    await capture(p, "large-plus-" + width);
    const popup = (await add.boundingBox())!;
    expect(
      popup.y + popup.height < before.y || popup.y >= before.y + before.height,
    ).toBeTruthy();
    await p.keyboard.press("Escape");
    await expect(add).toHaveCount(0);
    await field.fill("Das passt.");
    await expect(composer).toHaveCSS("height", "52px");
    await field.press("Shift+Enter");
    await expect(composer).toHaveClass(/expanded/);
    await field.press("Backspace");
    await expect(composer).not.toHaveClass(/expanded/);
    await field.fill("");
    await expect(btn(p, "Sprachchat")).toBeVisible();
    expect(issues).toEqual([]);
  });
}

for (const engine of [firefox, webkit]) {
  test(
    engine.name() + " · Langer Modellname, Eingabe, Regler, Fokus",
    async ({ baseURL }) => {
      const browser = await engine.launch();
      try {
        const touch = engine === webkit;
        const p = await browser.newPage({
          baseURL,
          locale: "de-DE",
          hasTouch: touch,
        });
        await longerModel(p);
        const issues = await start(p, touch ? 375 : 1366, touch ? 812 : 768);
        const group = p.locator(".modelChoose");
        if (touch) await group.tap();
        else await group.press("Enter");
        const slider = p.getByRole("slider", { name: "Denkaufwand" });
        await expect(slider).toBeVisible();
        await capture(p, engine.name() + "-effort");
        const rect = (await slider.boundingBox())!;
        if (touch)
          await p.touchscreen.tap(rect.x + rect.width - 19, rect.y + 18);
        else await slider.press("End");
        await expect(slider).toHaveAttribute("aria-valuetext", "Maximal");
        await slider.press("ArrowLeft");
        await expect(slider).toHaveAttribute("aria-valuetext", "Sehr hoch");
        await p.keyboard.press("Escape");
        await expect(group).toBeFocused();
        await expect(p.locator(".composer")).toHaveCSS("height", "52px");
        await p
          .locator(".composer textarea")
          .fill("Sieh dir diese Frage mal an. ".repeat(6));
        await expect(p.locator(".composer")).toHaveClass(/expanded/);
        await p.locator(".composer textarea").fill("");
        await expect(p.locator(".composer")).toHaveCSS("height", "52px");
        expect(issues).toEqual([]);
      } finally {
        await browser.close();
      }
    },
  );
}

test("Navigation gleitet ein, schließt und behält den Tastaturfokus", async ({
  page: p,
}) => {
  const issues = await start(p, 1366, 768);
  const nav = p.locator(".sidebar");
  const field = p.getByLabel("Nachricht", { exact: true });
  await btn(p, "Navigation schließen").click();
  await expect(nav).toHaveCSS("width", "60px");
  await btn(p, "Navigation öffnen").click();
  await expect(nav).toHaveCSS("width", "260px");
  await p.setViewportSize({ width: 360, height: 800 });
  const toggle = btn(p, "Navigation öffnen");
  await toggle.press("Enter");
  await expect(nav).toBeVisible();
  await expect(btn(p, "Navigation schließen")).toBeFocused();
  await capture(p, "drawer-360");
  await p.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(nav).toHaveCount(0);
  await p.keyboard.press("Shift+Escape");
  await expect(field).toBeFocused();
  await expect(p.locator(".composer")).toHaveAttribute("data-keyboard", "");
  await field.click();
  await expect(p.locator(".composer")).not.toHaveAttribute("data-keyboard", "");
  await p.emulateMedia({ reducedMotion: "reduce" });
  await toggle.click();
  await expect(nav).toBeVisible();
  expect(await nav.evaluate((el) => el.getAnimations().length)).toBe(0);
  await btn(p, "Navigation schließen").click();
  await expect(nav).toHaveCount(0);
  expect(issues).toEqual([]);
});

test("Wechseln und direkter Wiedereinstieg ohne falschen Menüinhalt", async ({
  page: p,
}) => {
  const issues = await start(p, 1366, 768);
  const choice = p.locator(".modelChoose");
  const popup = p.locator(".modelPopup");
  const slider = p.getByRole("slider", { name: "Denkaufwand" });
  for (const key of ["Home", "End", "ArrowLeft"]) {
    await choice.press("Enter");
    await expect(slider).toBeFocused();
    await slider.press(key);
    await p.keyboard.press("Escape");
    await expect(choice).toBeFocused();
  }
  await choice.click();
  await expect(slider).toHaveAttribute("aria-valuetext", "Hoch");
  await p.getByRole("button", { name: /Modell auswählen/ }).click();
  await btn(p, "Kompakt").click();
  await expect(popup).toHaveCount(0);
  await choice.click();
  await expect(btn(p, "Kompakt")).toBeVisible();
  await expect(slider).toHaveCount(0);
  await p
    .getByRole("button", { name: /Werkstatt.*Extern/ })
    .last()
    .click();
  await expect(popup).toHaveCount(0);
  await choice.click();
  await expect(slider).toBeVisible();
  expect(issues).toEqual([]);
});

test("Modellauswahl lädt ohne Layoutsprung und gibt den Fokus zurück", async ({
  page: p,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((ready) => (release = ready));
  await p.route("**/assets/Dialogs-*.js", async (route) => {
    await gate;
    await route.continue();
  });
  const errors = await start(p, 390, 844);
  const composer = p.locator(".composer");
  const input = p.getByLabel("Nachricht", { exact: true });
  const trigger = p.locator(".modelChoose");
  await input.fill("Ein einfacher Test");
  const before = (await composer.boundingBox())!;
  try {
    await trigger.click();
    await p.getByRole("button", { name: /Modell auswählen/ }).click();
    await btn(p, "Alle Modelle & Vergleich").click();
    await expect(p.locator(".dialogProgress")).toBeAttached();
    await expect(p.getByRole("dialog")).toHaveCount(0);
    expect(await composer.boundingBox()).toEqual(before);
    await expect(input).toHaveValue("Ein einfacher Test");
  } finally {
    release();
  }
  const modal = p.getByRole("dialog", { name: "Modell wählen" });
  await expect(modal).toBeVisible();
  await expect(p.getByRole("dialog")).toHaveCount(1);
  await expect(p.locator(".dialogProgress")).toHaveCount(0);
  await p.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await input.fill("Kurz");
  for (const width of [1440, 360, 390, 1400]) {
    await p.setViewportSize({ width, height: 844 });
    const narrow = await p.addStyleTag({
      content: ".chat .composer {width:160px !important}",
    });
    await expect(composer).toHaveClass(/expanded/);
    await input.fill("Kurz!");
    await expect(composer).toHaveClass(/expanded/);
    await narrow.evaluate((node) => node.remove());
    await expect(composer).not.toHaveClass(/expanded/);
    await input.fill("Kurz");
  }
  await expect(input).toHaveValue("Kurz");
  expect(errors).toEqual([]);
});

test("Schneller Wechsel zwischen Modellmenü, Suche und Eingabe per Tastatur", async ({
  page: p,
}) => {
  const issues = await start(p, 1366, 768);
  const choice = p.locator(".modelChoose");
  const modal = p.getByRole("dialog");
  for (const width of [1366, 768, 1920, 683, 360, 1366, 360]) {
    await p.setViewportSize({ width, height: 800 });
    await choice.press("Enter");
    await expect(modal).toBeVisible();
    await p.keyboard.press("Tab");
    await expect(modal.locator(":focus")).toHaveCount(1);
    await p.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await p.keyboard.press("Control+k");
    await expect(p.locator(".dialog")).toBeVisible();
    await p.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  }
  expect(issues).toEqual([]);
});

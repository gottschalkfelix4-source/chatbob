import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { login } from "../ui/support";
import { openAttachment } from "../chatAttachment";

const dir = ".local/canvas-checks/";
const byName = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const surface = (p: Page) => p.locator(".boardPaper>svg");
const current = (p: Page) => p.locator(".docInstance:not([hidden])");
const count = (p: Page) => p.locator(".boardPaper [data-mark]");
const upload = (p: Page) => p.locator(".chat input[type=file][multiple]");

async function enter(p: Page) {
  const issues: string[] = [];
  p.on("pageerror", (error) => issues.push(error.message));
  p.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      !r.url().startsWith("http://127.0.0.1:18425/")
    )
      issues.push("nonlocal request");
    if (/\/api\/(send|plan|helpers|jobs)\b/.test(r.url()))
      issues.push("unexpected model job");
  });
  await login(p);
  const prompt = p.getByLabel("Nachricht", { exact: true });
  // Login and a reload can both finish before the server-side draft arrives.
  await expect(prompt).toBeEditable();
  if (await p.locator(".chiprow .filetag").count()) {
    const reset = await p.request.put("/api/drafts/home:new:base", {
      headers: { "X-Chatbob": "1" },
      data: {},
    });
    expect(reset.ok()).toBe(true);
    await p.reload();
    await expect(prompt).toBeEditable();
    await expect(p.locator(".chiprow .filetag")).toHaveCount(0);
  }
  return issues;
}
async function create(p: Page, name = "Ideen") {
  await byName(p, "Anhänge und Werkzeuge").click();
  await byName(p, "Neues Dokument").click();
  const dialog = p.getByRole("dialog");
  await dialog.locator("select").selectOption("board");
  await dialog.getByLabel("Dateiname").fill(name);
  await byName(p, "Erstellen und öffnen").click();
  await expect(surface(p)).toBeVisible();
}
async function save(p: Page, n = 2) {
  await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
  await byName(p, "Speichern").click();
  await byName(p, "Version speichern").click();
  await expect(p.locator(".docHead")).toContainText("v" + n);
}
async function xy(p: Page, x: number, y: number) {
  return surface(p).evaluate(
    (el, [x, y]) => {
      const v = new DOMPoint(x, y).matrixTransform(
        (el as SVGSVGElement).getScreenCTM()!,
      );
      return { x: v.x, y: v.y };
    },
    [x, y],
  );
}
async function drag(p: Page, start: [number, number], end: [number, number]) {
  const a = await xy(p, ...start),
    b = await xy(p, ...end);
  await p.mouse.move(a.x, a.y);
  await p.mouse.down();
  await p.mouse.move(b.x, b.y, { steps: 6 });
  await p.mouse.up();
}
async function label(p: Page, s: string, x: number, y: number) {
  await byName(p, "Text").click();
  const target = await xy(p, x, y);
  await p.mouse.click(target.x, target.y);
  const dlg = p.getByRole("dialog");
  await dlg.getByLabel("Beschriftung").fill(s);
  await byName(p, "Text übernehmen").click();
}
async function capture(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    )
    .toBe(true);
  await p.screenshot({ path: dir + name + ".png", animations: "disabled" });
}
async function pixels(node: Locator) {
  await node
    .page()
    .evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  return node.screenshot({ animations: "disabled" });
}
test("Whiteboard · draw, move, edit, undo, save, reopen and export", async ({
  page: p,
}) => {
  const issues = await enter(p);
  await create(p);
  await byName(p, "Rechteck").click();
  await byName(p, "Füllen").click();
  await drag(p, [110, 145], [510, 360]);
  await expect(count(p)).toHaveCount(1);
  await label(p, "Entwurf", 220, 226);
  await byName(p, "Pfeil").click();
  await drag(p, [525, 248], [698, 248]);
  await byName(p, "Ellipse").click();
  await byName(p, "Grün").click();
  await drag(p, [715, 142], [1092, 364]);
  await label(p, "Freigabe", 806, 223);
  await byName(p, "Freihand").click();
  await drag(p, [210, 566], [818, 566]);
  await expect(count(p)).toHaveCount(6);
  await byName(p, "Rückgängig").click();
  await expect(count(p)).toHaveCount(5);
  await byName(p, "Wiederholen").click();
  await expect(count(p)).toHaveCount(6);
  await byName(p, "Auswählen").click();
  await drag(p, [420, 566], [420, 525]);
  await p.getByLabel("Zeichenobjekt").selectOption("F2");
  await byName(p, "Text ändern").click();
  await p.getByRole("dialog").getByLabel("Beschriftung").fill("Konzept");
  await byName(p, "Text übernehmen").click();
  await expect(surface(p)).toContainText("Konzept");
  await save(p);
  await expect(count(p)).toHaveCount(6);
  await expect(
    p.getByText("Version gesichert · v2", { exact: true }),
  ).toBeHidden();
  await capture(p, "board-desktop");
  for (const fmt of ["SVG", "PNG"]) {
    await byName(p, "Whiteboard exportieren").click();
    const download = p.waitForEvent("download");
    await p.getByRole("menuitem", { name: fmt + " · v2" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Ideen-v2." + fmt.toLowerCase());
    const raw = readFileSync(await file.path());
    if (fmt === "SVG") {
      expect(raw.toString()).toContain("Konzept");
      expect(raw.toString()).not.toContain("<script");
    } else {
      expect(raw.subarray(1, 4).toString()).toBe("PNG");
      expect(raw.readUInt32BE(16)).toBe(2400);
      expect(raw.readUInt32BE(20)).toBe(1600);
    }
  }
  await byName(p, "Versionen").click();
  await current(p)
    .locator(".entry")
    .filter({ hasText: "v1" })
    .locator("button.grow")
    .click();
  await expect(count(p)).toHaveCount(0);
  await expect(p.locator(".docHead")).toContainText("Historisch");
  await expect(byName(p, "Freihand")).toHaveCount(0);
  await byName(p, "Aktuellen Stand öffnen · v2").click();
  await expect(count(p)).toHaveCount(6);
  expect(issues).toEqual([]);
});

test("Whiteboard · resize, resume saved draft, erase and restore as new version", async ({
  page: p,
}) => {
  const issues = await enter(p);
  await create(p, "Werkplan");
  await byName(p, "Rechteck").click();
  await drag(p, [170, 170], [360, 300]);
  const rect = p.locator('[data-mark="F1"] rect');
  await expect(rect).toBeVisible();
  const width = Number(await rect.getAttribute("width"));
  await drag(p, [360, 300], [570, 600]);
  expect(Number(await rect.getAttribute("width"))).toBeGreaterThan(width + 190);
  await byName(p, "Weitere Zeichenaktionen").click();
  await p.getByRole("menuitem", { name: "Duplizieren" }).click();
  await expect(count(p)).toHaveCount(2);
  const second = p.locator('[data-mark="F2"] rect');
  const left = Number(await second.getAttribute("x"));
  await surface(p).press("Shift+ArrowRight");
  await expect(second).toHaveAttribute(
    "x",
    String(Math.round((left + 10) * 100) / 100),
  );
  await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
  await expect(byName(p, "Whiteboard exportieren")).toBeDisabled();
  await p.reload();
  await byName(p, "Bibliothek").click();
  await p
    .locator(".dataList")
    .getByText("Werkplan.board", { exact: true })
    .click();
  await expect(count(p)).toHaveCount(2);
  await expect(second).toHaveAttribute(
    "x",
    String(Math.round((left + 10) * 100) / 100),
  );
  await byName(p, "Radierer").click();
  const point = await xy(p, 330, 330);
  await p.mouse.click(point.x, point.y);
  await expect(count(p)).toHaveCount(1);
  await expect(rect).toBeVisible();
  await save(p);
  await byName(p, "Versionen").click();
  p.once("dialog", (dialog) => dialog.accept());
  await current(p)
    .locator(".entry")
    .filter({ hasText: "v1" })
    .getByRole("button", { name: "Wiederherstellen" })
    .click();
  await expect(p.locator(".docHead")).toContainText("v3");
  await expect(surface(p)).toBeVisible();
  await expect(count(p)).toHaveCount(0);
  expect(issues).toEqual([]);
});

test("STL · real geometry with depth, rotation, zoom and wireframe", async ({
  page: p,
}) => {
  const issues = await enter(p);
  await upload(p).setInputFiles(dir + "Rad.stl");
  await openAttachment(p, "Rad.stl");
  const area = p.locator(".modelArea"),
    canvas = area.locator("canvas");
  await expect(area).toContainText("576 Dreiecke");
  await expect(area).toHaveAttribute("data-engine", "webgl2");
  const first = await pixels(canvas);
  await capture(p, "wheel");
  await canvas.press("ArrowRight");
  expect((await pixels(canvas)).equals(first)).toBe(false);
  await byName(p, "Vergrößern").click();
  await expect(area).toContainText("120%");
  await byName(p, "120%").click();
  await byName(p, "Dreiecksnetz").click();
  await expect(byName(p, "Dreiecksnetz")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await pixels(canvas);
  await capture(p, "wheel-edges");
  await byName(p, "Ansicht zurücksetzen").click();
  await expect(area).toContainText("100%");
  expect((await pixels(canvas)).equals(first)).toBe(true);
  await expect(byName(p, "Speichern")).toHaveCount(0);
  expect(issues).toEqual([]);
});

test("OBJ · local fallback remains interactive without WebGL", async ({
  page: p,
}) => {
  await p.addInitScript(() => {
    const old = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: any[]
    ) {
      return args[0] === "webgl2" ? null : Reflect.apply(old, this, args);
    } as typeof old;
  });
  const issues = await enter(p);
  await upload(p).setInputFiles(dir + "Block.obj");
  await openAttachment(p, "Block.obj");
  const area = p.locator(".modelArea"),
    canvas = area.locator("canvas");
  await expect(area).toContainText("12 Dreiecke");
  await expect(area).toHaveAttribute("data-engine", "canvas");
  const first = await pixels(canvas);
  await byName(p, "Vorne").click();
  expect((await pixels(canvas)).equals(first)).toBe(false);
  await byName(p, "Ansicht zurücksetzen").click();
  await pixels(canvas);
  await capture(p, "obj-fallback");
  expect(issues).toEqual([]);
});

test.describe("touch", () => {
  test.use({
    viewport: { width: 360, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  test("Whiteboard · finger stroke and mobile editing", async ({ page: p }) => {
    const issues = await enter(p);
    await create(p, "Mobil");
    await byName(p, "Freihand").tap();
    const height = await p
      .locator(".docTools")
      .evaluate((el) => el.clientHeight);
    const cdp = await p.context().newCDPSession(p);
    for (let i = 0; i < 36; i++) {
      const target = await xy(p, 100 + 25 * i, 340 + 140 * Math.sin(i / 6));
      await cdp.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ ...target, id: 1 }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(count(p)).toHaveCount(1);
    await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
    expect(await p.locator(".docTools").evaluate((el) => el.clientHeight)).toBe(
      height,
    );
    expect(
      await p
        .locator(".docTools")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await byName(p, "Text").tap();
    await expect(byName(p, "Text")).toHaveAttribute("aria-pressed", "true");
    const pos = await xy(p, 420, 115);
    await p.touchscreen.tap(pos.x, pos.y);
    await p.getByRole("dialog").getByLabel("Beschriftung").fill("Ideenskizze");
    await byName(p, "Text übernehmen").tap();
    await expect(count(p)).toHaveCount(2);
    await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
    await capture(p, "board-mobile");
    await save(p);
    await expect(count(p)).toHaveCount(2);
    expect(issues).toEqual([]);
  });
  test("STL · mobile orbit and pinch", async ({ page: p }) => {
    const issues = await enter(p);
    await upload(p).setInputFiles(dir + "Rad.stl");
    await openAttachment(p, "Rad.stl");
    const area = p.locator(".modelArea"),
      canvas = area.locator("canvas");
    await expect(area).toContainText("576 Dreiecke");
    const bounds = (await canvas.boundingBox())!;
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    const cdp = await p.context().newCDPSession(p);
    const first = await pixels(canvas);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, id: 1 }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + 60, y: y + 30, id: 1 }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    expect((await pixels(canvas)).equals(first)).toBe(false);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: x - 50, y, id: 1 },
        { x: x + 50, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: x - 60, y, id: 1 },
        { x: x + 60, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(area).not.toContainText("100%");
    await area.getByRole("button", { name: /^\d+%$/ }).tap();
    await expect(area).toContainText("100%");
    await pixels(canvas);
    await capture(p, "wheel-mobile");
    expect(issues).toEqual([]);
  });
});

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";

const origin = "http://127.0.0.1:18570";
const formPassword = "Fiktives-Museum-321!";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });

async function shot(page: Page, name: string) {
  if (
    test.info().project.name !== "chromium" ||
    !process.env.CHATBOB_TEST_SCREENS
  )
    return;
  const dir = ".local/browser-screens";
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: dir + "/" + name + "-" + page.viewportSize()!.width + ".png",
    animations: "disabled",
  });
}
async function check(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(
    await p
      .locator(".interactiveBrowser")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  const a = await new AxeBuilder({ page: p })
    .include(".interactiveBrowser")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(a.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
}
async function workspace(p: Page, account: string) {
  const outside: string[] = [];
  p.on("pageerror", (err) => outside.push(err.name));
  await p.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin || u.protocol === "data:" || u.protocol === "blob:")
      return route.continue();
    outside.push(u.hostname);
    return route.abort();
  });
  const result = await p.request.post("/api/login", {
    headers: { "X-Chatbob": "1" },
    data: {
      email: account + "@example.test",
      password: "Synthetic Chatbob 358!",
    },
  });
  expect(result.status()).toBe(200);
  await p.goto("/");
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeVisible();
  if (!(await button(p, "Entdecken").isVisible()))
    await button(p, "Navigation öffnen").click();
  await button(p, "Entdecken").click();
  await button(p, "Browser").click();
  return outside;
}

async function open(
  p: Page,
  account = test.info().project.name === "webkit" ? "lena" : "nika",
) {
  const outside = await workspace(p, account);
  await button(p, "Interaktiv").click();
  await button(p, "museum.example").click();
  await expect(p.locator(".browserGate")).toContainText(
    "https://museum.example/",
  );
  const display = p.waitForResponse(async (r) => {
    if (!r.ok() || !/\/(decision|control)$/.test(r.url())) return false;
    return !!(await r.json()).view?.visible?.some(
      (v: { tag: string }) => v.tag === "input",
    );
  });
  await button(p, "Einmal abrufen").click();
  await expect(p.locator(".browserScreen img")).toBeVisible();
  const firstFrame = await (await display).json();
  const field = firstFrame.view.visible.find(
    (v: { tag: string }) => v.tag === "input",
  );
  return {
    outside,
    x: field.x / firstFrame.session.width,
    y: field.y / firstFrame.session.height,
  };
}

for (const [width, height] of [
  [1440, 900],
  [360, 800],
  [768, 1024],
  [1366, 768],
  [1920, 1080],
]) {
  test(
    "Interactive TLS login, hidden passwords, consent and closing " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height });
      const { outside, x, y } = await open(p);
      const input = p.getByLabel("Text für das gewählte Feld", { exact: true });
      const secret = p.getByLabel("Geschützte Eingabe", { exact: true });
      await check(p);
      await shot(p, "login");
      if (width === 768) {
        await button(p, "Vergrößern").click();
        await expect(p.locator(".expandedBrowser")).toBeVisible();
        await check(p);
        await p.keyboard.press("Escape");
        await expect(button(p, "Vergrößern")).toBeFocused();
      }
      if (width >= 1024) {
        const remote = p.locator(".browserScreen img");
        const size = await remote.evaluate((v: HTMLImageElement) => ({
          w: v.width,
          h: v.height,
        }));
        await remote.click({ position: { x: size.w * x, y: size.h * y } });
      } else {
        await button(p, "Nächstes Feld").press("Enter");
      }
      await expect(input).toBeVisible();
      await input.fill("Nika");
      await input.press("Enter");
      await expect(button(p, "Nächstes Feld")).toBeEnabled();
      await button(p, "Nächstes Feld").press("Enter");
      await expect(secret).toHaveAttribute("type", "password");
      await secret.fill(formPassword);
      await secret.press("Enter");
      await expect(button(p, "Nächstes Feld")).toBeEnabled();
      await button(p, "Enter").click();
      const gate = p.locator(".browserGate");
      await expect(gate).toContainText("POST");
      await expect(gate).toContainText("https://museum.example/anmelden");
      await expect(gate).toContainText("name, password");
      await expect(p.locator("body")).not.toContainText(formPassword);
      await check(p);
      await expect(button(p, "Einmal senden")).toBeEnabled();
      await shot(p, "approval");
      await button(p, "Einmal senden").click();
      await expect(gate).toContainText("/konto");
      await button(p, "Einmal abrufen").click();
      await expect(gate).toHaveCount(0);
      const summary = p.locator(".surfaceControls summary");
      await summary.click();
      await expect(p.locator(".surfaceControls")).toContainText(
        "Willkommen, Nika",
      );
      await button(p, "Vormerken").click();
      await expect(gate).toContainText("termin");
      await button(p, "Ablehnen").click();
      await expect(gate).toHaveCount(0);
      if (width === 1366) {
        // Simulate the tab visibility event (headless windows can stay visible in the background).
        await p.evaluate(() => {
          Object.defineProperty(document, "hidden", {
            value: true,
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await expect(p.locator(".livePrivacy")).toBeVisible();
        await p.evaluate(() => {
          Object.defineProperty(document, "hidden", {
            value: false,
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
      } else {
        await button(p, "Pausieren").click();
      }
      await expect(p.locator(".livePrivacy")).toBeVisible();
      await expect(p.locator(".browserScreen")).toHaveCount(0);
      await button(p, "Fortsetzen").click();
      await expect(p.locator(".browserScreen img")).toBeVisible();
      await shot(p, "profile");
      await button(p, "Sitzung beenden").click();
      await expect(p.locator(".liveHead")).toHaveCount(0);
      await expect(p.locator(".browserScreen img")).toHaveCount(0);
      expect(
        await p.evaluate(() =>
          JSON.stringify([localStorage, sessionStorage, document.cookie]),
        ),
      ).not.toContain(formPassword);
      expect(outside).toEqual([]);
      await logout(p);
    },
  );
}

test("Admin can revoke sign-in while another account has an unsent form", async ({
  page,
  browser,
}) => {
  const other = await browser.newContext({
    baseURL: origin,
    locale: "de-DE",
    serviceWorkers: "block",
  });
  const admin = await other.newPage();
  const headers = { "X-Chatbob": "1" };
  try {
    await workspace(admin, "ada");
    const { outside } = await open(page, "lena");
    await admin.getByText("Erlaubte Ziele verwalten", { exact: true }).click();
    const host = admin.getByRole("checkbox", { name: "museum.example" });
    await expect(host).toBeChecked();
    await button(page, "Nächstes Feld").click();
    const input = page.getByLabel("Text für das gewählte Feld", {
      exact: true,
    });
    await input.fill("Lena");
    await input.press("Enter");
    await button(page, "Nächstes Feld").click();
    const secret = page.getByLabel("Geschützte Eingabe", { exact: true });
    await secret.fill("Unsaved password");
    await button(page, "Pausieren").click();
    await expect(secret).toHaveCount(0);
    await button(page, "Fortsetzen").click();
    await expect(secret).toHaveValue("");
    await secret.fill(formPassword);
    await secret.press("Enter");
    await button(page, "Enter").click();
    await expect(page.locator(".browserGate")).toContainText("/anmelden");
    const snapshot = await page.locator(".interactiveBrowser").ariaSnapshot();
    expect(snapshot).toContain("Einmal senden");
    expect(snapshot).not.toContain(formPassword);
    const save = async () => {
      const reply = admin.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().endsWith("/api/browser/targets"),
      );
      await button(admin, "Ziele speichern").click();
      expect((await reply).status()).toBe(200);
      await expect(button(admin, "Ziele speichern")).toBeDisabled();
    };
    await host.uncheck();
    await save();
    await expect(page.locator(".liveHead")).toHaveCount(0, { timeout: 8500 });
    await expect(
      page.locator(".browserScreen,.liveInput,.browserGate"),
    ).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
    if (!(await button(page, "Entdecken").isVisible()))
      await button(page, "Navigation öffnen").click();
    await button(page, "Entdecken").click();
    await button(page, "Browser").click();
    await button(page, "Interaktiv").click();
    await expect(button(page, "museum.example")).toHaveCount(0);
    await expect(page.locator(".interactiveBrowser")).toContainText(
      "keine interaktiven Ziele",
    );
    await host.check();
    await save();
    expect(outside).toEqual([]);
  } finally {
    const policy = await admin.request.get("/api/browser/targets", { headers });
    if (policy.ok()) {
      const current = await policy.json();
      if (!current.interactive?.length)
        await admin.request.put("/api/browser/targets", {
          headers,
          data: {
            rev: current.rev,
            hosts: ["museum.example"],
            interactive: ["museum.example"],
          },
        });
    }
    await other.close();
  }
});

async function logout(p: Page) {
  const response = await p.request.post("/api/logout", {
    headers: { "X-Chatbob": "1" },
  });
  expect(response.ok()).toBe(true);
}

const form = (p: Page) => p.locator(".browserGate");
const controls = (p: Page) => p.locator(".surfaceControls");
async function end(p: Page) {
  await button(p, "Sitzung beenden").click();
  await expect(
    p.locator(".liveHead,.browserScreen,.liveInput,.browserGate"),
  ).toHaveCount(0);
}
async function allow(p: Page, path: string) {
  await expect(form(p)).toContainText("https://museum.example" + path);
  await button(p, "Einmal abrufen").click();
}
async function verify(p: Page, identity: "Nika" | "Lena", last: string) {
  await expect(form(p)).toHaveCount(0);
  await expect(controls(p)).toContainText("Willkommen, " + identity);
  await expect(controls(p)).toContainText("Vorher: " + last);
  await expect(controls(p)).not.toContainText(
    identity === "Nika" ? "Willkommen, Lena" : "Willkommen, Nika",
  );
}
async function login(p: Page, identity: "Nika" | "Lena") {
  await button(p, "Nächstes Feld").click();
  const input = p.getByLabel("Text für das gewählte Feld", { exact: true });
  await input.fill(identity);
  await input.press("Enter");
  await button(p, "Nächstes Feld").click();
  const secret = p.getByLabel("Geschützte Eingabe", { exact: true });
  await secret.fill(formPassword);
  await secret.press("Enter");
  await button(p, "Enter").click();
  await expect(form(p)).toContainText("/anmelden");
  await expect(form(p)).not.toContainText(formPassword);
  await button(p, "Einmal senden").click();
  await allow(p, "/konto");
  await verify(p, identity, "Leer");
}
async function refresh(p: Page, identity: "Nika" | "Lena") {
  await button(p, "Seite neu abrufen").click();
  await allow(p, "/konto");
  await verify(p, identity, identity);
}
test("Three isolated profiles, concurrent logins, sign-out and a fresh start", async ({
  browser,
}) => {
  const contexts = await Promise.all(
    Array.from({ length: 3 }, () =>
      browser.newContext({
        baseURL: origin,
        locale: "de-DE",
        serviceWorkers: "block",
      }),
    ),
  );
  try {
    const [a, b, c] = await Promise.all(contexts.map((c) => c.newPage()));
    // The same Chatbob account deliberately opens two different website accounts.
    const views = await Promise.all([
      open(a, "jana"),
      open(b, "finn"),
      open(c, "jana"),
    ]);
    await Promise.all([login(a, "Nika"), login(b, "Lena"), login(c, "Lena")]);
    await Promise.all([
      refresh(a, "Nika"),
      refresh(b, "Lena"),
      refresh(c, "Lena"),
    ]);
    await c.locator(".surfaceControls summary").click();
    await c
      .locator(".surfaceControls")
      .getByRole("button", { name: "Abmelden", exact: true })
      .click();
    await allow(c, "/abmelden");
    await allow(c, "/");
    await expect(controls(c)).toContainText("Kürzel");
    await Promise.all([refresh(a, "Nika"), refresh(b, "Lena"), end(c)]);
    await c
      .getByLabel("Interaktive Adresse", { exact: true })
      .fill("https://museum.example/konto");
    await c
      .locator(".interactiveBrowser")
      .getByRole("button", { name: "Öffnen", exact: true })
      .click();
    await allow(c, "/konto");
    await expect(controls(c)).toContainText("Ohne Anmeldung");
    await expect(controls(c)).toContainText("Leer");
    await expect(controls(c)).not.toContainText("Willkommen");
    await end(c);
    await expect(a.locator(".browserScreen img")).toBeVisible();
    await logout(b);
    await expect(
      b.locator(".liveHead,.browserScreen,.liveInput,.browserGate"),
    ).toHaveCount(0, { timeout: 11000 });
    await refresh(a, "Nika");
    await end(a);
    await Promise.all([logout(a), logout(c)]);
    expect(views.flatMap((v) => v.outside)).toEqual([]);
    for (const ctx of contexts) {
      expect((await ctx.cookies()).map((c) => c.name)).not.toContain("museum");
      expect(JSON.stringify(await ctx.storageState())).not.toContain(
        formPassword,
      );
    }
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

for (const [width, height] of [
  [320, 568],
  [393, 852],
  [768, 1024],
]) {
  test(
    "Touch login and rotated confirmations at " + width,
    { tag: "@touch" },
    async ({ page: p }) => {
      const portrait = { width, height },
        landscape = { width: height, height: width };
      await p.setViewportSize(portrait);
      await p.emulateMedia({ colorScheme: width === 393 ? "dark" : "light" });
      const { outside, x, y } = await open(p, "finn");
      await check(p);
      const screen = p.locator(".browserScreen img"),
        gate = p.locator(".browserGate");
      const fit = () =>
        expect
          .poll(() =>
            p.evaluate(
              () => document.documentElement.scrollWidth - window.innerWidth,
            ),
          )
          .toBeLessThanOrEqual(1);

      const input = p.getByLabel("Text für das gewählte Feld", { exact: true });
      const secret = p.getByLabel("Geschützte Eingabe", { exact: true });
      const insert = button(p, "Einsetzen");
      const next = button(p, "Nächstes Feld");
      await button(p, "Vergrößern").tap();
      await expect(p.locator(".expandedBrowser")).toBeVisible();
      await fit();
      await screen.scrollIntoViewIfNeeded();
      const size = await screen.evaluate((el) =>
        el.getBoundingClientRect().toJSON(),
      );
      await screen.tap({ position: { x: size.width * x, y: size.height * y } });
      await expect(input).toBeVisible();
      await input.tap();
      await input.fill("Nika");
      // Reduced height models the space left by a software keyboard.
      await p.setViewportSize({ width, height: Math.round(height * 0.57) });
      await fit();
      await insert.tap();
      await expect(input).toHaveValue("");
      await p.setViewportSize(portrait);
      await expect(next).toBeEnabled();
      await next.tap();
      await expect(secret).toHaveAttribute("type", "password");
      await secret.tap();
      await secret.fill(formPassword);
      await p.setViewportSize(landscape);
      await fit();
      await insert.tap();
      await expect(secret).toHaveValue("");
      await expect(button(p, "Enter")).toBeEnabled();
      await button(p, "Enter").tap();
      await expect(gate).toContainText("POST");
      await expect(gate).not.toContainText(formPassword);
      await expect(gate).toContainText("https://museum.example/anmelden");
      await check(p);
      await p.setViewportSize(portrait);
      await fit();
      await button(p, "Einmal senden").tap();
      await expect(gate).toContainText("/konto");
      await button(p, "Einmal abrufen").tap();
      await expect(gate).toHaveCount(0);
      await p.locator(".surfaceControls summary").tap();
      await expect(p.locator(".surfaceControls")).toContainText(
        "Willkommen, Nika",
      );
      await button(p, "Verkleinern").tap();
      await button(p, "Pausieren").tap();
      await expect(p.locator(".livePrivacy")).toBeVisible();
      await expect(screen).toHaveCount(0);
      await button(p, "Fortsetzen").tap();
      await expect(screen).toBeVisible();
      await button(p, "Sitzung beenden").tap();
      await expect(screen).toHaveCount(0);
      await expect(p.locator(".liveHead")).toHaveCount(0);
      await fit();
      expect(
        await p.evaluate(() =>
          JSON.stringify([localStorage, sessionStorage, document.cookie]),
        ),
      ).not.toContain(formPassword);
      expect(outside).toEqual([]);
      await logout(p);
    },
  );
}

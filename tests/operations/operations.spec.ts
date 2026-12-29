import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { address as root } from "./base";
const save = process.env.CHATBOB_OPS_SHOTS === "1";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const tab = async (page: Page, name: string) => {
  await page
    .locator(".tabs")
    .getByRole("button", { name, exact: true })
    .click();
};
async function capture(page: Page, size: string, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await expect(
    page.locator("input[type=password]").filter({ visible: true }),
  ).toHaveCount(name === "login" ? 1 : 0);
  expect(await page.locator(".dialog code.route").count()).toBe(0);
  if (save) {
    await page.mouse.move(1, 1);
    const path = fileURLToPath(
      new URL(
        "../../docs/screens/operations/" + size + "-" + name + ".png",
        import.meta.url,
      ),
    );
    await page.screenshot({
      path,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    });
  }
}
async function shell(page: Page) {
  if (!(await page.locator(".sidebar").isVisible())) {
    const open = button(page, "Navigation öffnen");
    if (!(await open.isVisible())) await page.goto("./");
    await button(page, "Navigation öffnen").click();
  }
  await expect(page.locator(".sidebar")).toBeVisible();
}

for (const size of ["desktop", "mobile"]) {
  const mobile = size === "mobile";
  test.describe(size, () => {
    test.use({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      deviceScaleFactor: 1,
    });
    test("prefix, manifest, accounts, groups, service incidents, retention, API key and tasks", async ({
      page,
    }) => {
      const external: string[] = [];
      const errors: string[] = [];
      page.on("response", (r) => {
        if (r.status() >= 500) errors.push(new URL(r.url()).pathname);
      });
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (url.startsWith(root)) return route.continue();
        external.push(new URL(url).pathname);
        return route.abort();
      });
      const cdp = await page.context().newCDPSession(page);
      if (mobile) {
        await cdp.send("Emulation.setSafeAreaInsetsOverride", {
          insets: { top: 24, bottom: 20 },
        });
      }
      await page.goto("./");
      await expect(page.locator("input[name=email]")).toBeVisible();
      const manifest = await cdp.send("Page.getAppManifest");
      expect(manifest.url).toBe(root + "chatbob.webmanifest");
      expect(manifest.errors).toEqual([]);
      const manifestData = JSON.parse(manifest.data!);
      expect(manifestData.display).toBe("standalone");
      expect(new URL(manifestData.scope, manifest.url).href).toBe(root);
      expect(new URL(manifestData.start_url, manifest.url).href).toBe(root);
      const issues = await cdp.send("Page.getInstallabilityErrors");
      expect(issues.installabilityErrors.map((x) => x.errorId)).toEqual([]);
      for (const icon of manifestData.icons) {
        const src = new URL(icon.src, manifest.url).href;
        expect(src.startsWith(root)).toBeTruthy();
        expect(
          (await page.request.get(src)).headers()["content-type"],
        ).toContain(icon.type);
      }
      expect(
        await page
          .locator("#root")
          .evaluate((el) => getComputedStyle(el).paddingTop),
      ).toBe(mobile ? "24px" : "0px");
      expect(
        await page.evaluate(
          async () => (await navigator.serviceWorker.getRegistrations()).length,
        ),
      ).toBe(0);
      await capture(page, size, "login");
      await page.locator("input[name=email]").fill("admin@example.test");
      await page.locator("input[name=password]").fill("Test only! local 390");
      await button(page, "Anmelden").click();
      await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
      await shell(page);
      await button(page, "Verwaltung").click();
      await expect(
        page
          .locator(".dataList")
          .getByText("Teaminferenz", { exact: true })
          .first(),
      ).toBeVisible();
      await button(page, "Einrichtung fortsetzen").click();
      await page
        .getByLabel("Verbindung für den Test")
        .selectOption({ label: "Teaminferenz" });
      await expect(button(page, "Testchat starten")).toBeEnabled();
      await capture(page, size, "connections");
      await tab(page, "Gruppen");
      await button(page, "Gruppe bearbeiten Redaktion").click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("Standardmodell");
      await capture(page, size, "group");
      await page.keyboard.press("Escape");
      await tab(page, "Konten");
      await page.getByRole("button", { name: /^Mira Beispiel/ }).click();
      await expect(dialog).toContainText("Teaminferenz · Lokal");
      await dialog
        .locator(".rights summary")
        .filter({ hasText: "Redaktion" })
        .click();
      await expect(dialog).toContainText("Modell · Gruppe Redaktion");
      await capture(page, size, "rights");
      await page.keyboard.press("Escape");
      await tab(page, "Zustand");
      await expect(page.locator(".ops")).toContainText(
        "Auftragsplätze je Verbindung",
      );
      await expect(page.locator(".ops")).toContainText("RAM-Spitze");
      await expect(page.locator(".ops")).toContainText("110 MiB");
      await expect(page.locator(".ops")).toContainText("512 KiB");
      await expect(page.locator(".ops")).toContainText("Prozess-CPU · 10 s");
      await expect(page.locator(".ops")).toContainText("4,5 %");
      await capture(page, size, "health");
      await tab(page, "Audit");
      const ops = page.locator(".ops");
      await ops.getByRole("searchbox").fill("abcdef012345");
      await expect(ops.getByRole("status")).toContainText("Anbieterprobe");
      await expect(ops.getByRole("status")).toContainText("Kapazitätsgrenze");
      const pending = page.waitForEvent("download");
      await button(page, "Diagnose").click();
      const report = JSON.parse(
        await readFile(await (await pending).path(), "utf8"),
      );
      expect(report.incident).toMatchObject({
        source: "probe",
        category: "rate",
      });
      expect(JSON.stringify(report)).not.toContain("abcdef012345");
      await tab(page, "Richtlinien");
      await page.locator('[data-setting="drafts"]').fill("7");
      await button(page, "Löschvorschau aktualisieren").click();
      await expect(page.getByRole("row", { name: /Entwürfe/ })).toContainText(
        "+1",
      );
      const table = page.locator(".retentionReview .opsTable");
      expect(
        await table.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2);
      await page.locator(".retentionReview").evaluate((el) => {
        const viewport = el.closest(".pageBody");
        if (viewport)
          viewport.scrollTop +=
            el.getBoundingClientRect().top -
            viewport.getBoundingClientRect().top -
            72;
      });
      await capture(page, size, "retention");
      await button(page, "Verwerfen").click();
      await expect(page.locator('[data-setting="drafts"]')).toHaveValue("14");
      await shell(page);
      await page.locator(".sidebar .profile").click();
      await page
        .getByRole("menuitem", { name: "Einstellungen", exact: true })
        .click();
      await tab(page, "Datenschutz");
      await expect(button(page, "Meine Aktivität exportieren")).toBeVisible();
      await capture(page, size, "privacy");
      await tab(page, "Sicherheit");
      await page.locator('[data-setting="api"]').getByRole("button").click();
      await dialog.getByLabel("Bezeichnung").fill("Lokaler Textchat");
      await dialog.getByLabel("Nur lokale Modelle ohne Weiterleitung").check();
      await dialog.getByRole("checkbox", { name: /Werkstatt/ }).check();
      await capture(page, size, "api");
      await button(page, "Schlüssel erzeugen").click();
      const shown = dialog.locator("code.route");
      await expect(shown).toBeVisible();
      const token = await shown.innerText();
      const scope = () =>
        page.request.get("api/v1/scope", {
          headers: { Authorization: "Bearer " + token },
        });
      expect((await (await scope()).json()).localOnly).toBe(true);
      await button(page, "Gesichert").click();
      await expect(dialog).toHaveCount(0);
      expect((await page.locator("body").innerText()).includes(token)).toBe(
        false,
      );
      await button(page, "Widerrufen").click();
      await expect(button(page, "Widerrufen")).toHaveCount(0);
      expect((await scope()).status()).toBe(401);
      await shell(page);
      await button(page, "Aufgaben").click();
      await expect(
        page.getByText("Redaktionsplan prüfen", { exact: true }).first(),
      ).toBeVisible();
      await capture(page, size, "tasks");
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
    });
  });
}

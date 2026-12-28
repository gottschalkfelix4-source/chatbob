import { chromium, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const fixture = JSON.parse(readFileSync(0, "utf8"));
const browser = await chromium.launch({
  args: ["--ignore-certificate-errors-spki-list=" + fixture.pin],
});
const ownerContext = await browser.newContext({
  locale: "de-DE",
  viewport: { width: 1360, height: 910 },
});
const page = await ownerContext.newPage();
page.setDefaultTimeout(9000);
const allowed = new Set([
  new URL(fixture.url).origin,
  new URL(fixture.provider).origin,
]);
const errors = [];
page.on("pageerror", (error) => errors.push(error.name));
const button = (name) => page.getByRole("button", { name, exact: true });
async function signIn(email) {
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(fixture.password);
  await button("Anmelden").click();
  await expect(page.locator(".sidebar .profile")).toBeVisible();
}
async function menu(label) {
  await page.locator(".sidebar .profile").click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}
async function signOut() {
  await page.evaluate(() => {
    sessionStorage.setItem("chatbob.check", "1");
    sessionStorage.setItem("unrelated", "1");
  });
  await menu("Abmelden");
  await expect(button("Anmelden")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("chatbob.check")))
    .toBeNull();
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("unrelated")),
    "1",
  );
}
async function operations() {
  await button("Einstellungen suchen").click();
  const search = page.getByRole("dialog", { name: "Einstellungen suchen" });
  await search.getByRole("searchbox").fill("Latenz");
  await search.getByRole("button", { name: /Zustand/ }).click();
  await expect(
    page.getByRole("heading", { name: "Betriebszustand" }),
  ).toBeVisible();
  await expect(page.getByText("Datenträger frei")).toBeVisible();
  await page.getByLabel("Auswertungszeitraum").selectOption("1");
  await button("Lokale Dienste prüfen").click();
  await expect(page.getByText(/Zuletzt geprüft/)).toBeVisible();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button("Diagnose").click(),
  ]);
  const raw = readFileSync(await file.path(), "utf8");
  const report = JSON.parse(raw);
  assert(report.at - report.since === 3600000 && report.free > 0);
  for (const secret of [
    fixture.password,
    fixture.admin,
    fixture.email,
    fixture.secret,
    "Nicht ausgewählter Text",
  ])
    assert(!raw.includes(secret));
  await button("Verbrauch").click();
  await expect(
    page.getByText(/Gespeicherte Werte in festen UTC-Fenstern/),
  ).toBeVisible();
  await page.getByLabel("Geltungsbereich").selectOption("group");
  await expect(page.getByLabel("Verbrauch anzeigen für")).toHaveValue("all");
  await button("Aufträge").click();
  await expect(
    page.getByRole("heading", { name: "Auftragsverlauf" }),
  ).toBeVisible();
  await button("Audit").click();
  await expect(
    page.getByRole("heading", { name: "Sicherheitsereignisse" }),
  ).toBeVisible();
  await page.getByLabel("Aktion, Konto oder Supportcode").fill("setup");
  await expect(
    page.getByRole("cell", { name: "setup", exact: true }),
  ).toBeVisible();
  await button("Sicherungen").click();
  await expect(
    page.getByRole("heading", { name: "Automatische Bereinigung" }),
  ).toBeVisible();
  await expect(page.getByText("Offline-Wiederherstellungsprobe")).toBeVisible();
  await expect(page.getByText(/direkt gelöscht/)).toBeVisible();
  await expect(page.getByText(/ops drill/)).toBeVisible();
  await button("Richtlinien").click();
  await button("Standardwerte einsetzen").click();
  await expect(
    page.getByRole("checkbox", { name: /Einzeln bestätigte interne/ }),
  ).not.toBeChecked();
  await button("Verbindungen").click();
}
async function publicLinks() {
  await button("Richtlinien").click();
  await page
    .getByRole("checkbox", { name: "Öffentliche Textlinks erlauben" })
    .check();
  await button("Speichern").click();
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible();
  await button("Nicht öffentlicher Testtitel").click();
  await button("Teilen").click();
  await button("Öffentliche Textlinks").click();
  const modal = page.getByRole("dialog", { name: "Öffentliche Textlinks" });
  await modal.getByRole("checkbox", { name: /Öffentlicher Absatz/ }).check();
  await button("Textvorschau prüfen").click();
  await expect(modal).not.toContainText("private@example.test");
  await expect(modal).not.toContainText("Nicht ausgewählter Text");
  await expect(button("Öffentlichen Link erstellen")).toBeDisabled();
  await modal.getByRole("checkbox").check();
  await button("Öffentlichen Link erstellen").click();
  const link = await modal.locator("input[readonly]").inputValue();
  assert(
    link.startsWith(fixture.url + "#shared/"),
    "configured URL and prefix",
  );
  const token = link.split("#shared/")[1];
  const previous = await page.context().newPage();
  const anonymous = await browser.newPage({
    viewport: { width: 375, height: 720 },
  });
  try {
    for (const [view, crossSite] of [
      [previous, false],
      [anonymous, true],
    ]) {
      const calls = [];
      const pageUrl = new URL("/test-start", fixture.provider).href;
      await view.route("**/*", async (route) => {
        const request = route.request();
        const address = new URL(request.url());
        if (!allowed.has(address.origin) || request.url().includes(token)) {
          errors.push("unexpected target");
          return route.abort();
        }
        if (request.url() === pageUrl) {
          return route.fulfill({
            contentType: "text/html",
            body: '<a href="' + link + '">Öffnen</a>',
          });
        }
        if (request.url().includes("/api/")) calls.push(address.pathname);
        await route.continue();
      });
      if (crossSite) {
        await view.goto(pageUrl);
        await view.getByRole("link").click();
      } else await view.goto(link);
      await expect(view.locator("article")).toContainText(
        "Öffentlicher Absatz",
      );
      await expect(view.locator("article")).not.toContainText(
        "Nicht ausgewählter Text",
      );
      await expect(view.locator("article")).not.toContainText(
        "private@example.test",
      );
      assert(
        await view.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "horizontal overflow",
      );
      assert(view.url() === fixture.url + "#shared", "fragment not removed");
      assert(calls.length > 0, "missing public request");
      for (const pathname of calls) {
        assert(
          pathname === "/chatbob/api/links/open",
          "unexpected private request",
        );
      }
    }
    await button("Widerrufen").click();
    await expect(modal.locator("input[readonly]")).toHaveCount(0);
    await anonymous.goto(link);
    await expect(anonymous.getByRole("alert")).toBeVisible();
    await expect(anonymous.locator("article")).not.toContainText(
      "Öffentlicher Absatz",
    );
  } finally {
    await previous.close();
    await anonymous.close();
  }
  await modal.getByRole("button", { name: "Schließen", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Teilen" })
    .getByRole("button", { name: "Schließen", exact: true })
    .click();
  await button("Verwaltung").click();
}
async function accounts() {
  const mail = "account-test@example.test";
  const modal = page.getByRole("dialog");
  await button("Konten").click();
  await button("CSV-Import").click();
  await modal
    .locator("textarea")
    .fill(
      "email,name\n" + mail + ",Testkonto\n" + fixture.email + ",Duplicate",
    );
  await button("Vorschau").click();
  await expect(modal.getByText("Konto vorhanden")).toBeVisible();
  await modal.getByRole("checkbox").check();
  await button("Konten anlegen").click();
  await expect(modal.getByText(/1 Konto angelegt/)).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await modal
    .getByRole("button", { name: "Schließen", exact: true })
    .last()
    .click();
  await expect(modal, "CSV import closed").toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button("Konten exportieren").click(),
  ]);
  const report = JSON.parse(readFileSync(await file.path(), "utf8"));
  assert(report.accounts.some((item) => item.email === mail));
  assert(
    report.accounts.every(
      (item) =>
        !("password" in item) && !("identity" in item) && !("code" in item),
    ),
  );
  await page.getByText(mail, { exact: true }).click();
  await modal
    .locator('select:has(option[value="archived"])')
    .selectOption("archived");
  await button("Vorschau").click();
  await button("Speichern").click();
  await expect(modal, "archive preview applied").toHaveCount(0);
  await button("Übergabe und Löschung").click();
  const option = await modal
    .getByRole("option", { name: /Testkonto/ })
    .getAttribute("value");
  await modal.getByRole("combobox").first().selectOption(option);
  await modal
    .locator('select:has(option[value="delete"])')
    .selectOption("delete");
  await button("Auswirkungen prüfen").click();
  await modal.locator('input[type="email"]').fill(mail);
  await modal.getByRole("checkbox").check();
  await button("Konto endgültig löschen").click();
  await expect(modal, "deletion preview applied").toHaveCount(0);
  await expect(page.getByText(mail, { exact: true })).toHaveCount(0);
}
try {
  await page.route("**/*", (route) =>
    allowed.has(new URL(route.request().url()).origin)
      ? route.continue()
      : route.abort(),
  );
  await page.goto(fixture.url);
  await button("Registrieren").click();
  await expect(page.getByLabel("Einladungscode (optional)")).toHaveJSProperty(
    "required",
    false,
  );
  await button("Zurück zur Anmeldung").click();
  await signIn(fixture.admin);
  await button("Verwaltung").click();
  await operations();
  await publicLinks();
  await accounts();
  await button("SSO").click();
  await page
    .locator('input[placeholder="https://login.example.org"]')
    .fill(fixture.provider);
  await page.getByRole("checkbox", { name: /Interner Anbieter/ }).check();
  await page.locator('input[name="clientId"]').fill(fixture.client);
  await page.locator('input[name="clientSecret"]').fill(fixture.secret);
  await button("Adresse prüfen").click();
  await page.getByRole("checkbox", { name: /Ziel freigeben/ }).check();
  await button("Prüfen und aktivieren").click();
  await expect(button("SSO abschalten")).toBeVisible();
  await expect(page.locator('input[name="clientSecret"]')).toHaveValue("");
  await signOut();
  await signIn(fixture.email);
  await menu("Einstellungen");
  await button("Sicherheit").click();
  await page
    .locator("summary")
    .filter({ hasText: "Zentrale Anmeldung" })
    .click();
  await page.getByLabel("Lokales Passwort").fill(fixture.password);
  await button("Zum Anbieter").click();
  await expect(button("Verknüpfen")).toBeVisible();
  await expect(page.getByText(fixture.email, { exact: true })).toBeVisible();
  assert.equal(page.url(), fixture.url + "#oidc");
  await button("Verknüpfen").click();
  await expect(page.locator(".sidebar .profile")).toBeVisible();
  await signOut();
  await button("Zentral anmelden").click();
  await expect(page.getByText(fixture.email, { exact: true })).toBeVisible();
  await button("Anmelden").click();
  await expect(page.locator(".sidebar .profile")).toContainText("Lena");
  assert.equal(page.url(), fixture.url);
  await signOut();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      chromium: browser.version(),
      tls: true,
      prefix: true,
      sessionStorage: true,
      optionalInvite: true,
      accountLifecycle: true,
      operations: true,
      publicLinks: true,
      linked: true,
      signIn: true,
    }),
  );
} catch (error) {
  // Keep authorization values, browser state and user text out of diagnostics.
  const safe = String(error)
    .split("\n")
    .filter(
      (line) =>
        !line.includes("https://") &&
        !line.includes("http://") &&
        !line.includes("#shared/") &&
        !line.includes(fixture.secret),
    );
  console.error([safe[0], ...safe.slice(-10)].join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close();
}

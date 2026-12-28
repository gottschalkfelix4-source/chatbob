import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";

const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const dialog = (p: Page) => p.getByRole("dialog");
const listings = (p: Page) => p.locator(".releaseCatalog .studioOpen");
const card = (p: Page, name: string) => listings(p).filter({ hasText: name });
async function enter(p: Page, templates = false) {
  const issues: string[] = [],
    actions: string[] = [];
  p.on("pageerror", (error) => issues.push(error.message));
  await p.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== "http://127.0.0.1:18427") {
      issues.push("Non-local request");
      return route.abort();
    }
    if (req.method() === "POST") {
      if (/\/api\/(send|plan|voice|tasks|media)\b/.test(url.pathname))
        issues.push("No automatic model actions");
      if (/\/api\/(tools|tool-actions)\//.test(url.pathname))
        actions.push(url.pathname.split("/").at(-1)!);
    }
    return route.continue();
  });
  await login(p);
  if (await btn(p, "Navigation öffnen").isVisible())
    await btn(p, "Navigation öffnen").click();
  await btn(p, "Entdecken").click();
  if (templates) await btn(p, "Vorlagen").click();
  await btn(p, "Erweiterungen").click();
  await expect(card(p, "Testhelfer")).toBeVisible();
  return { issues, actions };
}
async function shot(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  for (const node of await p
    .locator(".releaseCatalog,[role=dialog],.releaseDetail,.releasePlan")
    .all()) {
    expect(
      await node.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(3);
  }
  await p.screenshot({
    path: ".local/extension-checks/" + name + ".png",
    animations: "disabled",
  });
}
async function decide(p: Page, action: string, pattern: RegExp) {
  await btn(p, action).click();
  await expect(btn(p, action)).toBeDisabled();
  await dialog(p).getByRole("checkbox", { name: pattern }).check();
  await btn(p, action).click();
}

test("Review, publish and withdraw one version without changing the source", async ({
  page: p,
}) => {
  const result = await enter(p);
  await expect(listings(p)).toHaveCount(3);
  await shot(p, "gallery");
  await btn(p, "Einreichen").click();
  const modal = dialog(p);
  await modal
    .getByRole("combobox", { name: "Quelle", exact: true })
    .selectOption({ label: "Vorlage · Wochenplan · v1" });
  await expect(btn(p, "Zur Prüfung einreichen")).toBeDisabled();
  await modal.getByRole("checkbox", { name: /Gruppe/ }).check();
  await modal.getByRole("checkbox", { name: /diesen Stand/ }).check();
  await btn(p, "Zur Prüfung einreichen").click();
  await expect(card(p, "Wochenplan")).toContainText("In Prüfung");
  await card(p, "Wochenplan").click();
  await expect(btn(p, "Veröffentlichen")).toHaveCount(0);
  await decide(p, "Prüfung bestätigen", /alle Ziele/);
  await expect(btn(p, "Veröffentlichen")).toBeVisible();
  await expect(modal).toContainText("Geprüft, Freigabe offen");
  await decide(p, "Veröffentlichen", /Diese geprüfte Version/);
  await expect(modal).toHaveCount(0);
  await btn(p, "Geprüfte Galerie").click();
  await expect(card(p, "Wochenplan")).toBeVisible();
  await p.getByLabel("Erweiterungen suchen").fill("Wochen");
  await expect(listings(p)).toHaveCount(1);
  await btn(p, "Prüfung und Verlauf").click();
  await card(p, "Wochenplan").click();
  await decide(p, "Zurückziehen", /Galerie entfernen/);
  await expect(card(p, "Wochenplan")).toContainText("Zurückgezogen");
  await btn(p, "Geprüfte Galerie").click();
  await expect(listings(p)).toHaveCount(3);
  await expect(card(p, "Wochenplan")).toHaveCount(0);
  await btn(p, "Zurück zur Bibliothek").click();
  await btn(p, "Vorlagen").click();
  await expect(
    p.locator(".studioOpen").filter({ hasText: "Wochenplan" }),
  ).toBeVisible();
  expect(result).toEqual({ issues: [], actions: [] });
});

test("Use the reviewed assistant with the selected starter", async ({
  page: p,
}) => {
  const result = await enter(p);
  await card(p, "Testhelfer").click();
  await expect(dialog(p)).toContainText("Anweisungen");
  await expect(dialog(p)).toContainText("Werkstatt");
  await shot(p, "assistant");
  await btn(p, "Assistent öffnen").click();
  await dialog(p).getByRole("radio", { name: "Wie geht es weiter?" }).check();
  await btn(p, "Im Chat verwenden").click();
  await expect(p.getByLabel("Nachricht", { exact: true })).toHaveValue(
    "Wie geht es weiter?",
  );
  await expect(p.locator(".chiprow")).toContainText("@Testhelfer");
  expect(result).toEqual({ issues: [], actions: [] });
});

test("Opening a tool does not run it, existing approval runs only the fixture", async ({
  page: p,
}) => {
  const result = await enter(p);
  await card(p, "Archivsuche").click();
  await expect(dialog(p)).toContainText("127.0.0.1:18429");
  await expect(dialog(p)).toContainText("0 EUR");
  await shot(p, "tool");
  await btn(p, "Werkzeug öffnen").click();
  await dialog(p).getByLabel("Eingabe (JSON)").fill('{"query":"Natur"}');
  expect(result).toEqual({ issues: [], actions: [] });
  await btn(p, "Vorschau erstellen").click();
  await expect(dialog(p)).toContainText("Diesen Aufruf prüfen");
  expect(result.actions).toEqual(["preview"]);
  await btn(p, "Nur diesmal ausführen").click();
  await expect(dialog(p)).toContainText("Lokales Suchergebnis");
  expect(result).toEqual({
    issues: [],
    actions: ["preview", "approve", "execute"],
  });
});

test.describe("touch", () => {
  test.use({
    viewport: { width: 360, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  test("Find a reviewed template and fill it on a phone", async ({
    page: p,
  }) => {
    const result = await enter(p, true);
    await shot(p, "gallery-mobile");
    await card(p, "Projektnotiz").tap();
    await expect(dialog(p)).toContainText("Vorlagentext");
    await shot(p, "template-mobile");
    await btn(p, "Vorlage ausfüllen").tap();
    await dialog(p).getByLabel("Thema", { exact: true }).fill("Technik");
    await btn(p, "Einsetzen").tap();
    await expect(p.getByLabel("Nachricht", { exact: true })).toHaveValue(
      /über Technik/,
    );
    expect(result).toEqual({ issues: [], actions: [] });
  });
});

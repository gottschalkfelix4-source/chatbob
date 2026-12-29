import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";

const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const dialog = (p: Page) => p.getByRole("dialog");
const listings = (p: Page) => p.locator(".releaseCatalog .studioOpen");
const card = (p: Page, name: string) => listings(p).filter({ hasText: name });
const directory = "/api/assistants/directory";
async function details(p: Page, name: string) {
  const search = await p.request.get(directory, {
    params: { view: "manage", q: name },
  });
  expect(search.ok()).toBe(true);
  const { items } = await search.json();
  const id = items.find((e: { state: string }) => e.state === "published").id;
  const current = await p.request.get(
    directory + "/entry/" + id + "?view=manage",
  );
  expect(current.ok()).toBe(true);
  return current.json();
}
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

  test("Reduce gallery audience after a parallel withdrawal without changing direct rights", async ({
    page: p,
  }) => {
    const result = await enter(p, true);
    const modal = dialog(p);
    const box = (name: RegExp) => modal.getByRole("checkbox", { name });
    const narrow = btn(p, "Zielgruppe verkleinern");
    await btn(p, "Einreichen").tap();
    await modal
      .getByRole("combobox", { name: "Quelle", exact: true })
      .selectOption({ label: "Vorlage · Teamkalender · v1" });
    for (const name of [/Irma/, /Lin/, /Seminar/, /diesen Stand/])
      await box(name).check();
    await btn(p, "Zur Prüfung einreichen").tap();
    await card(p, "Teamkalender").tap();
    await decide(p, "Prüfung bestätigen", /alle Ziele/);
    await decide(p, "Veröffentlichen", /Diese geprüfte Version/);
    await expect(modal).toHaveCount(0);
    await card(p, "Teamkalender").tap();
    await narrow.tap();
    await expect(narrow).toBeDisabled();
    await box(/Lin/).check();
    await box(/Galeriezugriff/).check();
    await box(/Irma/).check();
    await expect(box(/Galeriezugriff/)).not.toBeChecked();
    await expect(box(/Seminar/)).toBeDisabled();
    await box(/Irma/).uncheck();
    await expect(modal).toContainText("Verbleibende Freigaben · 2 / 3");
    await box(/Galeriezugriff/).check();
    await expect(narrow).toBeInViewport({ ratio: 1 });
    await expect(p.locator(".toast")).toHaveCount(0);
    await shot(p, "withdraw-mobile");

    // A second tab takes away a different gallery route during confirmation.
    const row = await details(p, "Teamkalender");
    const match = row.audience.find(
      (target: { name: string }) => target.name === "Irma",
    );
    const parallel = await p.request.post(
      directory + "/entry/" + row.id + "/exclude",
      {
        headers: { "X-Chatbob": "1" },
        data: {
          stamp: row.stamp,
          scope: row.scope,
          confirmed: true,
          audience: [{ type: "user", id: match.id }],
        },
      },
    );
    expect(parallel.ok()).toBe(true);
    const stale = p.waitForResponse(
      (response) =>
        response.url().endsWith("/exclude") &&
        response.request().method() === "POST",
    );
    await narrow.tap();
    expect((await stale).status()).toBe(409);
    await expect(modal).toContainText("Zurückgenommene Freigaben · 1");
    await expect(modal).not.toContainText("Irma");
    await narrow.tap();
    await box(/Lin/).check();
    await expect(box(/Seminar/)).toBeDisabled();
    await box(/Galeriezugriff/).check();
    await narrow.tap();
    await expect(narrow).toHaveCount(0);
    await expect(modal).toContainText("Zurückgenommene Freigaben · 2");
    await expect(modal).toContainText("Seminar");
    const remaining = await details(p, "Teamkalender");
    expect(remaining.audience.map((v: { name: string }) => v.name)).toEqual([
      "Seminar",
    ]);
    await decide(p, "Zurückziehen", /Galerie entfernen/);
    await expect(card(p, "Teamkalender")).toContainText("Zurückgezogen");
    expect(result).toEqual({ issues: [], actions: [] });
  });
});

test("A withdrawn gallery template cannot be inserted from an already open form", async ({
  page: p,
}) => {
  const result = await enter(p, true);
  await card(p, "Projektnotiz").click();
  await btn(p, "Vorlage ausfüllen").click();
  await dialog(p).getByLabel("Thema", { exact: true }).fill("Nicht einsetzen");
  await expect(btn(p, "Einsetzen")).toBeEnabled();
  const row = await details(p, "Projektnotiz");
  const parallel = await p.request.post(
    directory + "/entry/" + row.id + "/withdraw",
    {
      headers: { "X-Chatbob": "1" },
      data: { stamp: row.stamp, confirmed: true },
    },
  );
  expect(parallel.ok()).toBe(true);
  await btn(p, "Einsetzen").click();
  await expect(dialog(p)).toContainText("Verzeichniseintrag nicht verfügbar");
  await expect(p.getByLabel("Nachricht", { exact: true })).toHaveValue("");
  expect(result).toEqual({ issues: [], actions: [] });
});

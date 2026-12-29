import { test, expect, type Page } from "@playwright/test";
const byName = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const row = (page: Page, name: string) =>
  page
    .locator(".dataList .entry")
    .filter({ hasText: "/mock/" + name.toLowerCase() });
const choose = async (page: Page, name: string) => {
  await row(page, name).locator(".grow").click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:18449"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await page.locator("input[name=email]").fill("admin@example.test");
  await page.locator("input[name=password]").fill("Test only! local 390");
  await byName(page, "Anmelden").click();
  await byName(page, "Verwaltung").click();
  await expect(row(page, "Nord")).toBeVisible();
});

test("a delayed model discovery stays with the original connection", async ({
  page,
}) => {
  await choose(page, "Nord");
  let release!: () => void;
  let received!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    received = resolve;
  });
  await page.route("**/api/connections/*/probe", async (route) => {
    const response = await route.fetch();
    received();
    await gate;
    await route.fulfill({ response });
  });
  await byName(page, "Modellliste prüfen").click();
  await ready;
  await choose(page, "Sued");
  const catalogue = page.locator(".providerCatalog");
  await expect(catalogue).toContainText("extra/sued");
  await expect(byName(page, "Modellliste prüfen")).toBeDisabled();
  release();
  await expect(byName(page, "Modellliste prüfen")).toBeEnabled();
  await expect(catalogue).toContainText("extra/sued");
  await expect(catalogue).not.toContainText("extra/nord");
  await choose(page, "Nord");
  await expect(catalogue).toContainText("extra/nord");
  await catalogue.getByRole("searchbox").fill("extra");
  await expect(catalogue).not.toContainText("local/sample");
  await catalogue.getByRole("button", { name: "Übernehmen" }).click();
  await expect(
    catalogue.getByRole("button", { name: "Übernehmen" }),
  ).toHaveCount(0);
  const items = (await (await page.request.get("/api/connections")).json())
    .items;
  expect(items.find((entry: any) => entry.name === "Nord").models.length).toBe(
    2,
  );
  expect(items.find((entry: any) => entry.name === "Sued").models.length).toBe(
    1,
  );
});

test("dynamic token ceilings on a narrow screen are the same after save", async ({
  page,
}) => {
  await choose(page, "Vorschau");
  await page.setViewportSize({ width: 390, height: 844 });
  await byName(page, "Modell bearbeiten").click();
  const dialog = page.getByRole("dialog"),
    limits = dialog.locator(".providerLimits");
  await expect(limits).toContainText("1.048.576");
  await expect(limits).toContainText("65.536");
  await dialog.getByText("Grenzen anpassen", { exact: true }).click();
  await dialog.getByLabel("Laufzeitkontext").fill("16384");
  await dialog.getByLabel("Max. Ausgabe").fill("4096");
  await expect(limits).toContainText("16.384");
  await expect(limits).toContainText("Manuell 4.096");
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(3);
  await byName(page, "Modell speichern").click();
  await expect(dialog).toHaveCount(0);
  await byName(page, "Modell bearbeiten").click();
  await expect(limits).toContainText("Laufzeit 16.384");
  await expect(limits).toContainText("Manuell 4.096");
  await dialog.getByText("Grenzen anpassen", { exact: true }).click();
  await byName(page, "Anbieterwerte übernehmen").click();
  await expect(limits).toContainText("65.536");
  await expect(limits).not.toContainText("Manuell");
  await expect(limits).toContainText("Laufzeit 16.384");
});

test("preview uses the actual route, makes one measured call and enforces the quota", async ({
  page,
}) => {
  await choose(page, "Probe");
  const requests: string[] = [];
  const provider = (
    await (await page.request.get("/api/connections")).json()
  ).items.find((item: any) => item.name === "Probe");
  const model = provider.models[0];
  const binding = {
    modelId: model.id,
    modelRev: model.rev,
    exact: model.meta.exact,
    connectionRev: provider.rev,
  };
  const bound: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/probe")) requests.push(r.url());
    if (/\/probe(\/preview)?$/.test(r.url())) bound.push(r.postDataJSON());
  });
  await byName(page, "Test").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Answer briefly: 2+3=?");
  await expect(dialog).toContainText("/mock/probe/v1/chat/completions");
  await expect(dialog).toContainText("16 Ausgabe");
  expect(requests).toEqual([]);
  await byName(page, "Streaming").click();
  await expect(dialog).toHaveCount(0);
  expect(bound).toEqual([
    expect.objectContaining(binding),
    expect.objectContaining({ ...binding, action: "stream", confirmed: true }),
  ]);
  await expect(page.getByText(/Gemessen · 12 Eingabe/)).toContainText(
    "1 Ausgabe",
  );
  await byName(page, "Test").click();
  await expect(dialog).toContainText("Kontingent messages");
  await expect(byName(page, "Streaming")).toHaveCount(0);
  expect(requests.length).toBe(1);
  await page.keyboard.press("Escape");
  await row(page, "Probe")
    .getByRole("button", { name: "Mehr", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Verbrauch und Warteschlange", exact: true })
    .click();
  await expect(dialog).toContainText("Gemessen 12");
  await expect(dialog).toContainText("Reserviert 0");
  await expect(dialog).toContainText("Abrechnungszeitraum");
  await page.keyboard.press("Escape");
  await checkLegacyPreview(page);
});

async function checkLegacyPreview(page: Page) {
  await choose(page, "Sued");
  let calls = 0;
  await page.route("**/api/connections/*/probe", (route) => {
    calls++;
    return route.abort();
  });
  await page.route("**/api/connections/*/probe/preview", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    delete data.modelId;
    await route.fulfill({ response, json: data });
  });
  await byName(page, "Test").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("Seite neu laden");
  for (const name of ["Chat", "Streaming", "Abbruch"]) {
    await expect(dialog.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  }
  expect(calls).toBe(0);
}

test("local parameter preview keeps zero and reset preserves the privacy toggle", async ({
  page,
}) => {
  await byName(page, "Neuer Chat").click();
  const open = async () => {
    await byName(page, "Anhänge und Werkzeuge").click();
    await byName(page, "Modellparameter").click();
  };
  await open();
  const dialog = page.getByRole("dialog");
  const controls = dialog.locator(".parameterPreview");
  await expect(controls).toContainText("Modellprofil");
  const privacy = dialog.getByRole("checkbox", {
    name: /Ohne persönliche Anweisungen/,
  });
  await privacy.check();
  await dialog.locator("textarea").fill('{"temperature":0}');
  await expect(controls).toContainText("Dieser Chat");
  await expect(controls.locator("code").first()).toHaveText("0");
  await byName(page, "Für diesen Chat übernehmen").click();
  await open();
  await expect(controls.locator("code").first()).toHaveText("0");
  await expect(privacy).toBeChecked();
  await byName(page, "Chatwerte zurücksetzen").click();
  await expect(controls).toContainText("Modellprofil");
  await expect(privacy).toBeChecked();
});

test("dependency review prevents removal, local disable takes effect immediately", async ({
  page,
}) => {
  const target = row(page, "Sperre");
  await target.getByRole("button", { name: "Mehr", exact: true }).click();
  await page.getByRole("menuitem", { name: "Entfernen", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Modelle · 1");
  await expect(byName(page, "Endgültig entfernen")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Schließen", exact: true })
    .last()
    .click();
  await target.getByRole("button", { name: "Mehr", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Deaktivieren", exact: true })
    .click();
  await expect(target).toContainText("Inaktiv");
  await choose(page, "Sperre");
  await expect(byName(page, "Test")).toBeDisabled();
  await expect(byName(page, "Modellliste prüfen")).toBeDisabled();
});

async function newConnection(page: Page, name: string, path: string) {
  await byName(page, "Verbindung").click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Name", { exact: true }).fill(name);
  await d
    .getByLabel("Basis-URL", { exact: true })
    .fill("http://127.0.0.1:18449/mock/" + path);
  await d.getByLabel("Internes Netzwerkziel").check();
  await d.getByLabel("Das Gateway kann Daten weiterleiten").uncheck();
  await d
    .getByLabel("Dieses Ziel und die aufgelösten Adressen freigeben")
    .check();
  return d;
}

test("T02 discovery denied, manual model, fresh setup and exact chat on the chosen gateway", async ({
  page,
}) => {
  const probes: string[] = [];
  const sends: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/probe")) probes.push(req.postDataJSON().action);
    if (req.url().endsWith("/send")) sends.push(req.url());
  });
  await byName(page, "Einrichtung fortsetzen").click();
  const panel = page.locator(".providerSetup");
  const dialog = await newConnection(page, "Werkstatt", "manual/team/v1/");
  await expect(dialog.locator(".route")).toContainText(
    "/team/v1/chat/completions",
  );
  await byName(page, "Verbindung speichern").click();
  await expect(panel).toContainText("Nicht verfügbar");
  expect(probes).toEqual(["models"]);
  await byName(page, "Modell-ID eintragen").click();
  await dialog.getByLabel("Modell-ID", { exact: true }).fill("local/sample");
  await dialog.getByLabel("Anzeigename", { exact: true }).fill("Werkstatt");
  await byName(page, "Modell speichern").click();
  await expect(panel).toContainText("Nur Administration");
  await byName(page, "Antwort prüfen").click();
  await expect(dialog.locator(".route")).toContainText(
    "/mock/manual/team/v1/chat/completions",
  );
  await byName(page, "Chat").click();
  await expect(panel).toContainText("Erfolgreich");
  await expect(panel).toContainText("Nicht verfügbar");
  expect(probes).toEqual(["models", "chat"]);
  await page.reload();
  await byName(page, "Verwaltung").click();
  await byName(page, "Einrichtung fortsetzen").click();
  await panel
    .getByLabel("Verbindung für den Test")
    .selectOption({ label: "Werkstatt" });
  await expect(panel).toContainText("Erfolgreich");
  await expect(panel).toContainText("Nicht verfügbar");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(3);
  await byName(page, "Testchat starten").click();
  const input = page.getByLabel("Nachricht", { exact: true });
  await expect(input).toHaveValue("Wie viel ist 2 + 3?");
  expect(sends).toEqual([]);
  await input.press("Enter");
  await expect(
    page.getByText("Werkstattprobe ergibt fünf.", { exact: true }).first(),
  ).toBeVisible();
  expect(sends).toHaveLength(1);
  expect(probes).toEqual(["models", "chat"]);
});

test("disabled or manually configured connections make no discovery request", async ({
  page,
}) => {
  const probes: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/probe")) probes.push(r.url());
  });
  await byName(page, "Einrichtung fortsetzen").click();
  const dialog = await newConnection(page, "Offline", "offline");
  await dialog.getByLabel("Verbindung aktivieren").uncheck();
  await expect(dialog).toContainText("kein Listenabruf");
  await byName(page, "Verbindung speichern").click();
  await expect(row(page, "Offline")).toContainText("Inaktiv");
  await expect(byName(page, "Modellliste prüfen")).toBeDisabled();
  await newConnection(page, "Ohne Liste", "manualOnly");
  await dialog.getByLabel(/Beim Speichern Modellliste/).uncheck();
  await byName(page, "Verbindung speichern").click();
  await expect(page.locator(".providerSetup")).toContainText("Ungeprüft");
  await expect(byName(page, "Modellliste prüfen")).toBeEnabled();
  expect(probes).toEqual([]);
});

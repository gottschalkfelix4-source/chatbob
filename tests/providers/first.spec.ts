import { test, expect } from "@playwright/test";

const host = "http://127.0.0.1:18447";
test.use({ baseURL: host });

test("T01 protected setup, registration policy, provider probe and first local chat", async ({
  page,
}) => {
  const probes: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/probe")) probes.push(r.postDataJSON().action);
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === host
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await expect(page.getByText("Datenbank bereit")).toBeVisible();
  await expect(
    page.getByText(/Office-Konvertierung ist optional/),
  ).toBeVisible();
  await page.locator("input[name=code]").fill("invalid-attempt");
  await page.locator("input[name=name]").fill("Setup");
  await page.locator("input[name=email]").fill("first@example.test");
  await page.locator("input[name=password]").fill("Test only! local 390");
  await page.locator("select[name=registration]").selectOption("closed");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByText(/Einrichtungscode ungültig/)).toBeVisible();
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [1024, 700],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    const formBottom = await page
      .locator(".login")
      .evaluate((el) => el.getBoundingClientRect().bottom);
    const footer = await page
      .locator(".authFoot")
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(footer).toBeGreaterThanOrEqual(formBottom);
  }
  await page.locator("input[name=code]").fill("synthetic-setup-only-42");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  const panel = page.locator(".providerSetup");
  await expect(panel).toBeVisible();
  expect(
    (await (await page.request.get("/api/boot")).json()).registration,
  ).toBe("closed");
  expect(probes).toEqual([]);
  await panel
    .getByRole("button", { name: "Ersten Anbieter verbinden" })
    .click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Name", { exact: true }).fill("Werkstatt");
  await d
    .getByLabel("Basis-URL", { exact: true })
    .fill(host + "/mock/manual/team/v1");
  await d.getByLabel("Internes Netzwerkziel").check();
  await d
    .getByRole("button", { name: "Interne Ziele für Administratoren zulassen" })
    .click();
  await expect(
    d.getByRole("button", {
      name: "Interne Ziele für Administratoren zulassen",
    }),
  ).toHaveCount(0);
  await d.getByLabel("Das Gateway kann Daten weiterleiten").uncheck();
  await d
    .getByLabel("Dieses Ziel und die aufgelösten Adressen freigeben")
    .check();
  await d.getByRole("button", { name: "Verbindung speichern" }).click();
  await expect(panel).toContainText("Nicht verfügbar");
  await panel.getByRole("button", { name: "Modell-ID eintragen" }).click();
  await d.getByLabel("Modell-ID", { exact: true }).fill("local/sample");
  await d.getByLabel("Anzeigename", { exact: true }).fill("Werkstatt");
  await d.getByRole("button", { name: "Modell speichern" }).click();
  await panel.getByRole("button", { name: "Freigabe bearbeiten" }).click();
  await expect(d.getByText("Modell freigeben")).toBeVisible();
  await d.getByRole("button", { name: "Abbrechen" }).click();
  await panel.getByRole("button", { name: "Antwort prüfen" }).click();
  await d.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(panel).toContainText("Erfolgreich");
  await panel.getByRole("button", { name: "Testchat starten" }).click();
  const input = page.getByLabel("Nachricht", { exact: true });
  await expect(input).toHaveValue("Wie viel ist 2 + 3?");
  await input.press("Enter");
  await expect(
    page.getByText("Werkstattprobe ergibt fünf.", { exact: true }).first(),
  ).toBeVisible();
  expect(probes).toEqual(["models", "chat"]);
  await page.reload();
  await expect(page.locator("input[name=code]")).toHaveCount(0);
  expect((await (await page.request.get("/api/boot")).json()).setup).toBe(
    false,
  );
});

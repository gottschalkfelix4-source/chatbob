import { expect, test, type Page } from "@playwright/test";

const root = "http://127.0.0.1:18449";
const headers = { "X-Chatbob": "1" };
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === root
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await page.locator("input[name=email]").fill("evidence@example.test");
  await page.locator("input[name=password]").fill("Test only! local 390");
  await button(page, "Anmelden").click();
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
});

async function create(
  page: Page,
  key: string,
  extra: Record<string, unknown> = {},
) {
  const name = "Prüfprofil " + key;
  const co = await page.request.put("/api/connections/new", {
    headers,
    data: {
      name,
      url: root + "/mock/" + key,
      internal: true,
      approved: true,
      forwarding: false,
      protocol: "chat",
    },
  });
  expect(co.ok()).toBeTruthy();
  const connection = (await co.json()).id;
  const profile = { name, connection, exact: "local/sample" };
  const model = await page.request.put("/api/models/new", {
    headers,
    data: { ...profile, params: { temperature: 0.7 }, ...extra },
  });
  expect(model.ok()).toBeTruthy();
  const mid = (await model.json()).id;
  const update = async (delta: Record<string, unknown>) => {
    const changed = await page.request.put("/api/models/" + mid, {
      headers,
      data: { ...profile, ...delta },
    });
    expect(changed.ok()).toBeTruthy();
  };
  await page.reload();
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
  return { mid, name, update };
}

for (const width of [1440, 390]) {
  test(
    "T02 saved limits, manual evidence, partial and changed report " + width,
    async ({ page }) => {
      const key = "evidence-" + width;
      const { name } = await create(page, key);
      const calls: string[] = [];
      page.on("request", (req) => {
        if (req.url().endsWith("/probe")) calls.push(req.postDataJSON().action);
        if (req.url().endsWith("/send")) calls.push("chat");
      });
      await button(page, "Verwaltung").click();
      await page
        .locator(".dataList .entry")
        .filter({ hasText: "/mock/" + key })
        .locator(".grow")
        .click();
      const discover = button(page, "Modellliste prüfen");
      await discover.click();
      await expect(discover).toBeEnabled();
      await page.setViewportSize({ width, height: width === 390 ? 844 : 920 });
      const edit = button(page, "Modell bearbeiten"),
        dialog = page.getByRole("dialog"),
        limits = dialog.getByRole("region", { name: "Wirksame Grenzen" }),
        bounds = dialog.getByText("Grenzen anpassen", { exact: true }),
        caps = dialog.getByText("Fähigkeiten und Parameter", { exact: true }),
        stream = dialog.getByRole("combobox", {
          name: "Streaming",
          exact: true,
        }),
        field = dialog.getByRole("combobox", {
          name: "Ausgabefeld",
          exact: true,
        });
      await edit.click();
      await expect(limits).toContainText("65.536");
      await expect(limits).toContainText("max_completion_tokens");
      await bounds.click();
      await expect(field.locator('[value="max_tokens"]')).toBeDisabled();
      await field.selectOption("max_completion_tokens");
      await dialog.getByLabel("Max. Ausgabe", { exact: true }).fill("512");
      await dialog.getByLabel("Laufzeit · Ausgabe", { exact: true }).fill("24");
      await dialog
        .getByLabel("Laufzeit · Eingabe", { exact: true })
        .fill("4096");
      await expect(limits).toContainText("Manuell 512");
      await expect(limits).toContainText("Laufzeit 24");
      await expect(limits).toContainText("Laufzeit 4.096");
      await caps.click();
      const evidence = dialog.locator(".providerCapabilities");
      await expect(evidence).toContainText("Nicht unterstützt");
      await stream.selectOption("unsupported");
      const reason = dialog.getByLabel("Streaming · Begründung", {
        exact: true,
      });
      await expect(reason).toHaveValue("");
      await reason.fill("Synthetische Prüfung");
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(3);
      await button(page, "Modell speichern").click();
      await expect(dialog).toHaveCount(0);
      await edit.click();
      await caps.click();
      await expect(reason).toHaveValue("Synthetische Prüfung");
      await stream.selectOption("auto");
      await expect(reason).toHaveCount(0);
      await bounds.click();
      await button(page, "Auf automatisch · Ausgabe").click();
      await expect(limits).not.toContainText("Manuell 512");
      await expect(limits).toContainText("Laufzeit 24");
      await button(page, "Modell speichern").click();
      await expect(dialog).toHaveCount(0);
      await discover.click();
      await expect(discover).toBeEnabled();
      await edit.click();
      await expect(limits).toContainText("unvollständig");
      await expect(limits).toContainText("Frühere Meldung 65.536");
      await caps.click();
      await expect(stream).toHaveValue("auto");
      await page.keyboard.press("Escape");
      await discover.click();
      await expect(
        page.getByText(/In letzter Liste nicht enthalten/).first(),
      ).toBeVisible();
      await discover.click();
      await expect(
        page.getByText(/Ausgabefeld nicht unterstützt/).first(),
      ).toBeVisible();
      await page.reload();
      await page.locator(".modelChoose").click();
      const blocked = page.locator(".pickerLine").filter({ hasText: name });
      await expect(blocked).toBeDisabled();
      await expect(blocked).toContainText("Ausgabefeld nicht unterstützt");
      await page.getByText("Alle Modelle & Vergleich", { exact: true }).click();
      const pick = dialog.getByRole("button").filter({ hasText: name });
      await expect(pick).toBeDisabled();
      expect(calls).toEqual(["models", "models", "models", "models"]);
    },
  );
}

test("T09 stale reply cap recovers the draft without changing overrides or privacy", async ({
  page,
}) => {
  const { name, update } = await create(page, "budget", {
    context: 1048576,
    output: 65536,
    outputField: "max_completion_tokens",
  });
  await page.locator(".modelChoose").click();
  await page.locator(".pickerLine").filter({ hasText: name }).click();
  await expect(page.locator(".modelChoose")).toContainText(name);
  const draft = page.getByLabel("Nachricht", { exact: true }),
    dialog = page.getByRole("dialog");
  const sends: Record<string, unknown>[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/send")) sends.push(req.postDataJSON());
  });
  await button(page, "Anhänge und Werkzeuge").click();
  await button(page, "Modellparameter").click();
  const out = dialog.getByLabel("Ausgabelimit", { exact: true }),
    privacy = dialog.getByRole("checkbox", {
      name: /Ohne persönliche Anweisungen/,
    }),
    controls = dialog.locator(".parameterPreview");
  await expect(out).toHaveAttribute("max", "65536");
  await out.fill("100");
  await privacy.check();
  await dialog.locator("textarea").fill('{"temperature":0}');
  await expect(controls).toContainText("max_completion_tokens");
  await button(page, "Für diesen Chat übernehmen").click();
  const text = "Wie viel ist 2 + 3?";
  await draft.fill(text);
  await update({ runtimeOutput: 16 });
  await draft.press("Enter");
  await expect(page.locator(".budgetIssue")).toContainText("höchstens 16");
  await expect(draft).toHaveValue(text);
  await button(page, "Antwortlänge anpassen").click();
  await button(page, "Antwortlänge automatisch wählen").click();
  await expect(controls).toContainText("Automatisch bis 16");
  await expect(out).toHaveAttribute("max", "16");
  await expect(privacy).toBeChecked();
  await expect(dialog.locator("textarea")).toHaveValue(/"temperature": 0/);
  await button(page, "Für diesen Chat übernehmen").click();
  await update({ runtimeInput: 1 });
  await draft.press("Enter");
  await expect(page.locator(".budgetIssue")).toContainText("Eingabe zu lang");
  await expect(button(page, "Antwortlänge anpassen")).toHaveCount(0);
  await expect(draft).toHaveValue(text);
  await button(page, "Entwurf bearbeiten").click();
  await expect(draft).toBeFocused();
  expect(sends).toHaveLength(0);
  await update({ runtimeInput: 4096 });
  await draft.press("Enter");
  await expect(
    page.getByText("Werkstattprobe ergibt fünf.", { exact: true }).first(),
  ).toBeVisible();
  expect(sends).toHaveLength(1);
  expect(sends[0].noPersonal).toBe(true);
  expect(sends[0].params).toEqual({ temperature: 0 });
  expect(sends[0].output).toBeUndefined();
});

test("T25 previous profile evidence and a single measured incomplete probe", async ({
  page,
}) => {
  const { name } = await create(page, "diagnose", {
    outputField: "max_completion_tokens",
    runtimeOutput: 16,
  });
  const calls: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/probe")) calls.push(req.postDataJSON().action);
  });
  await button(page, "Verwaltung").click();
  await button(page, "Einrichtung fortsetzen").click();
  const setup = page.locator(".providerSetup"),
    dialog = page.getByRole("dialog");
  await setup
    .getByLabel("Verbindung für den Test")
    .selectOption({ label: name });
  await button(page, "Antwort prüfen").click();
  await expect(dialog).toContainText("max_completion_tokens");
  await expect(dialog).toContainText("16 Ausgabe");
  expect(calls).toEqual([]);
  await dialog.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(setup).toContainText("Erfolgreich");
  await button(page, "Modell bearbeiten").click();
  await dialog.getByText("Grenzen anpassen", { exact: true }).click();
  await dialog.getByLabel("Laufzeit · Ausgabe", { exact: true }).fill("5");
  await button(page, "Modell speichern").click();
  await expect(setup).toContainText("Älteres Profil · erneut prüfen");
  await button(page, "Antwort prüfen").click();
  await expect(dialog).toContainText("5 Ausgabe");
  expect(calls).toEqual(["chat"]);
  await dialog.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(setup).toContainText("Fehlgeschlagen");
  await expect(
    page.getByText(/Ausgabelimit bei Modelltest erreicht/).first(),
  ).toBeVisible();
  await expect(page.getByText(/Supportcode/).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "Abgeschnittenes Fragment",
  );
  expect(calls).toEqual(["chat", "chat"]);
});

test("T09 English comparison uses each automatic limit and enforces the lower fixed bound", async ({
  page,
}) => {
  const first = await create(page, "compare-a", {
    context: 1048576,
    output: 65536,
    outputField: "max_completion_tokens",
  });
  const second = await create(page, "compare-b", {
    context: 4096,
    output: 128,
    runtimeInput: 384,
    runtimeOutput: 24,
  });
  const request = await page.request.patch("/api/profile", {
    headers,
    data: { lang: "en", locale: "en-US", model: first.mid },
  });
  expect(request.ok()).toBeTruthy();
  const calls: string[] = [];
  page.on("request", (req) => {
    if (/\/(send|probe)$/.test(req.url())) calls.push(req.url());
  });
  try {
    await page.reload();
    await expect(page.locator(".modelChoose")).toContainText(first.name);
    await page.locator(".modelChoose").click();
    await page.getByText("All models & comparison", { exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("checkbox", { name: "Compare two to four models" })
      .check();
    const item = dialog.getByRole("button").filter({ hasText: second.name });
    await expect(item).toContainText("384 input");
    await expect(item).toContainText("4,096 context");
    await item.click();
    await button(page, "Compare (2)").click();
    await button(page, "Attachments and tools").click();
    await button(page, "Model parameters").click();
    const out = dialog.getByLabel("Output limit", { exact: true }),
      values = dialog.getByRole("region", { name: "Effective parameters" });
    await expect(out).toHaveAttribute("max", "24");
    await expect(values).toContainText("Automatic, up to 65,536");
    await expect(values).toContainText("Automatic, up to 24");
    await expect(values).toContainText("max_completion_tokens");
    await expect(values).toContainText("max_tokens");
    await out.fill("25");
    await expect(dialog).toContainText("Output limit exceeded");
    await expect(button(page, "Apply to this chat")).toBeDisabled();
    await out.fill("24");
    await expect(values).toContainText("This chat");
    await expect(button(page, "Apply to this chat")).toBeEnabled();
    expect(calls).toEqual([]);
  } finally {
    const reset = await page.request.patch("/api/profile", {
      headers,
      data: { reset: ["lang", "locale", "model"] },
    });
    expect(reset.ok()).toBeTruthy();
  }
});

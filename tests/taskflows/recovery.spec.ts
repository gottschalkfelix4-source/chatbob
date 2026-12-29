import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function login(page: Page, name: string) {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:18448"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await page.locator("input[name=email]").fill(name + "@example.test");
  await page.locator("input[name=password]").fill("Test only! local 390");
  await button(page, "Anmelden").click();
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
}

test("Project task stays private and a revoked, already open file notice never loads the file", async ({
  page,
  request,
}) => {
  await login(page, "hanna");
  await button(page, "Projekte").click();
  await page
    .getByRole("main")
    .getByRole("button", { name: /^Lesewerkstatt/ })
    .click();
  await page
    .locator(".projectDetails")
    .getByRole("button", { name: "Aufgaben", exact: true })
    .click();
  const section = page.getByRole("region", {
    name: "Meine Aufgaben im Projekt",
  });
  await expect(section).toContainText("Projektdatei prüfen");
  await button(page, "Projektaufgabe").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Lesewerkstatt");
  await dialog
    .getByLabel("Woran möchtest du erinnert werden?")
    .fill("Meine Abgabe");
  await dialog
    .locator("input[type=datetime-local]")
    .first()
    .fill("2043-05-04T07:15");
  await dialog
    .getByLabel("Bezugsdatei (optional)")
    .selectOption({ label: "Rohdaten.txt" });
  await button(page, "Vorschau").click();
  await expect(dialog).toContainText("Projekt · Lesewerkstatt · Nur für dich");
  await button(page, "Zeitplan speichern").click();
  await expect(section).toContainText("Meine Abgabe");
  const task = (await (await page.request.get("/api/tasks")).json())[0];
  const headers = { "X-Chatbob": "1" };
  const owner = await request.post("/api/login", {
    headers,
    data: { email: "admin@example.test", password: "Test only! local 390" },
  });
  expect(owner.ok()).toBe(true);
  expect(
    await (await request.get("/api/tasks?project=" + task.project.id)).json(),
  ).toEqual([]);
  await page.getByRole("button", { name: /^Benachrichtigungen/ }).click();
  const linked = button(page, "Bezugsdatei öffnen · Rohdaten.txt");
  await expect(linked).toBeVisible();
  const revoked = await request.post(
    "/api/items/" + task.project.id + "/share",
    { headers, data: { audience: "user", target: task.owner, actions: [] } },
  );
  expect(revoked.ok()).toBe(true);
  const opened: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().includes("/api/files/") ||
      r.url().includes("/api/items/" + task.file.id)
    )
      opened.push(r.url());
  });
  const stale = page.waitForResponse((r) =>
    r.url().includes("/notifications/read"),
  );
  await linked.click();
  expect((await stale).status()).toBe(404);
  await expect(dialog).toContainText("Keine Benachrichtigungen");
  await expect(linked).toHaveCount(0);
  await expect(page.locator(".docPane .docHead:visible")).toHaveCount(0);
  expect(opened).toEqual([]);
  expect(await (await page.request.get("/api/tasks")).json()).toEqual([]);
});

test("T06 historical notifications, full count, read states and late clicks after account change", async ({
  page,
}) => {
  await login(page, "marie");
  const notices = page.getByRole("button", { name: /^Benachrichtigungen/ });
  await expect(notices).toHaveAccessibleName("Benachrichtigungen 107");
  await notices.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".entry")).toHaveCount(25);
  await button(page, "Ältere").click();
  await expect(dialog).toContainText("Seite 2");
  await button(page, "Ältere").click();
  await expect(dialog).toContainText("Seite 3");
  const old = page.waitForResponse((r) => r.url().includes("/runs/") && r.ok());
  await dialog
    .getByRole("button", { name: /Nur für Marie/ })
    .first()
    .click();
  await old;
  await expect(dialog.locator(".taskHistory section.callout")).toContainText(
    "Geplant",
  );
  await button(page, "Schließen").click();
  await expect(notices).toHaveAccessibleName("Benachrichtigungen 106");
  await notices.click();
  await button(page, "Alle als gelesen markieren").click();
  await expect(button(page, "Als ungelesen markieren")).toHaveCount(25);
  await button(page, "Schließen").click();
  await expect(notices).toHaveAccessibleName("Benachrichtigungen 0");
  await notices.click();
  const marking = page.waitForResponse(
    (r) => r.url().includes("/notifications/read") && r.ok(),
  );
  await button(page, "Als ungelesen markieren").first().click();
  const stale = (await marking).url();
  await button(page, "Nur ungelesene").click();
  await expect(dialog.locator(".entry")).toHaveCount(1);
  await expect(dialog).toContainText("Nur für Marie");
  await button(page, "Schließen").click();
  await page.locator(".sidebar .profile").click();
  await page.getByRole("menuitem", { name: "Abmelden" }).click();
  await page.locator("input[name=email]").waitFor();
  await login(page, "cleo");
  const blocked = await page.request.post(stale, {
    headers: { "X-Chatbob": "1" },
    data: { id: "all" },
  });
  expect(blocked.status()).toBe(403);
  await notices.click();
  await expect(dialog).toContainText("Keine Benachrichtigungen");
  await expect(page.locator("body")).not.toContainText("Nur für Marie");
});

test("T19 the preview resolves DST beyond the first five dates and explains the shifted slot", async ({
  page,
}) => {
  await login(page, "jules");
  await button(page, "Aufgaben").first().click();
  await button(page, "Neue Aufgabe").click();
  await page.setViewportSize({ width: 360, height: 800 });
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Woran möchtest du erinnert werden?")
    .fill("Frühe Sichtprüfung");
  await dialog.getByLabel("Beginn", { exact: true }).fill("2030-01-10T02:30");
  await dialog.getByLabel("Zeitzone").fill("Europe/Berlin");
  await dialog.getByLabel("Wiederholung").selectOption("daily");
  await button(page, "Vorschau").click();
  await expect(dialog).toContainText("2030-03-31 02:30");
  await dialog.getByLabel("Beginn", { exact: true }).fill("2030-03-30T02:30");
  const fold = dialog.getByLabel("Doppelte Uhrzeit");
  if (!(await fold.isVisible()))
    await dialog.getByText("Ende, Ausnahmen und Zeitumstellung").click();
  await fold.selectOption("first");
  await dialog.getByLabel("Fehlende Uhrzeit").selectOption("next");
  await dialog.getByLabel(/Ausnahmen \(JJJJ/).fill("2030-04-01");
  await button(page, "Vorschau").click();
  const preview = dialog.locator(".taskPreview");
  await expect(preview.locator("li")).toHaveCount(5);
  await expect(preview.locator(".taskTimeChange")).toContainText("verschoben");
  await expect(preview.locator(".taskTimeChange")).toContainText("03:30");
  await expect(preview.locator("li").nth(1)).toContainText("GMT+2");
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(3);
  await button(page, "Zeitplan speichern").click();
  await expect(
    page.getByRole("region", { name: "Gespeicherte Aufgabe" }),
  ).toContainText("Frühe Sichtprüfung");
});

for (const timing of ["before", "during", "connected"]) {
  test("T06 synthetic notification worker account " + timing, async () => {
    const handlers: Record<string, (arg: any) => void> = {};
    const shown: any[] = [];
    const calls: string[] = [];
    let closed = 0;
    const script = readFileSync(
      new URL("../../public/task-worker.js", import.meta.url),
      "utf8",
    );
    const scope = "https://test.invalid/prefix/task-notifications/";
    const registration = {
      scope,
      showNotification: async (title: string, options: any) => {
        shown.push({
          ...options,
          title,
          close: () => {
            closed++;
          },
        });
      },
      getNotifications: async () => shown,
    };
    const self = {
      registration,
      location: { href: "https://test.invalid/prefix/task-worker.js" },
      navigator: { language: "de" },
      addEventListener: (name: string, handler: (arg: any) => void) => {
        handlers[name] = handler;
      },
    };
    const fetch = async (url: URL) => {
      calls.push(url.pathname);
      return {
        ok: true,
        json: async () =>
          url.pathname.endsWith("/push/permit")
            ? { ok: true, display: "a".repeat(64), channel: "a" }
            : url.pathname.endsWith("/push/shown")
              ? { ok: timing === "connected" }
              : {
                  items: [
                    {
                      id: timing === "before" ? "b" : "a",
                      kind: "push",
                      verified: true,
                      usable: true,
                    },
                  ],
                },
      };
    };
    runInNewContext(script, { self, fetch, URL });
    let result: Promise<void> | undefined;
    handlers.push({
      data: {
        json: () => ({ id: "notice", proof: "proof", purpose: "notify" }),
      },
      waitUntil: (p: Promise<void>) => {
        result = p;
      },
    });
    await result;
    expect(shown.length).toBe(timing === "before" ? 0 : 1);
    expect(closed).toBe(timing === "during" ? 1 : 0);
    if (shown.length) expect(shown[0].body).toBe("Neue Benachrichtigung.");
    expect(
      calls.every((path) => path.startsWith("/prefix/api/task-channels")),
    ).toBe(true);
  });
}

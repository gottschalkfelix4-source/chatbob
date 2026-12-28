import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { createHmac } from "node:crypto";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const modal = (p: Page) => p.getByRole("dialog");
const text = "Die isolierte Prüfung ist abgeschlossen.";

async function login(p: Page, name: string, openEvents = true) {
  await p.context().route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== "http://127.0.0.1:18464")
      return route.abort();
    return route.continue();
  });
  // Keep the generated test key entirely inside this disposable page.
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          (window as any).fakeCopied = value;
        },
      },
    }),
  );
  await p.goto("./");
  await p.locator("input[name=email]").fill(name + "@example.test");
  await p.locator("input[name=password]").fill("Test only! local 390");
  await button(p, "Anmelden").click();
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeVisible();
  const nav = button(p, "Navigation öffnen");
  if (await nav.isVisible()) await nav.click();
  await button(p, "Aufgaben").first().click();
  if (!openEvents) return;
  await button(p, "Ereignisquellen").click();
  await expect(modal(p)).toBeVisible();
}
async function takeKey(p: Page) {
  await expect(modal(p).getByRole("status")).toContainText(
    "nur jetzt sichtbar",
  );
  await button(p, "Schlüssel kopieren").click();
  const key = await p.evaluate(() => {
    const value = (window as any).fakeCopied as string;
    delete (window as any).fakeCopied;
    return value;
  });
  expect(typeof key === "string" && key.length === 43).toBeTruthy();
  await button(p, "Ausblenden").click();
  const leaked = await p.evaluate(
    (value) =>
      [
        document.body.innerText,
        location.href,
        JSON.stringify(sessionStorage),
        JSON.stringify(localStorage),
      ].some((field) => field.includes(value)),
    key,
  );
  expect(leaked).toBe(false);
  return key;
}
async function register(p: Page, name: string) {
  await button(p, "Quelle hinzufügen").click();
  await p.getByLabel("Name der Quelle").fill(name);
  await p.getByLabel("Feste Nachricht").fill(text);
  await p.getByLabel("Limit pro 24 h").fill("3");
  await expect(p.locator(".eventPreview")).toContainText(text);
  await button(p, "Quelle erstellen").click();
  const token = await takeKey(p);
  const endpoint = await p.locator(".eventAddress").innerText();
  expect(endpoint).toMatch(
    /^http:\/\/127\.0\.0\.1:18464\/lab\/api\/task-events\/incoming\/[a-f0-9]{32}$/,
  );
  return { endpoint, token };
}
async function submit(
  client: APIRequestContext,
  endpoint: string,
  token: string,
  id: number,
) {
  const source = endpoint.split("/").at(-1);
  const data = JSON.stringify({ id }),
    time = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", token)
    .update(["chatbob.task-events.v1", source, time, data].join("\n"))
    .digest("hex");
  const reply = await client.post(endpoint, {
    data,
    headers: {
      "Content-Type": "application/json",
      "X-Chatbob": "1",
      "X-Chatbob-Time": time,
      "X-Chatbob-Signature": "v1=" + signature,
    },
  });
  return reply.status();
}

test("T19 · signierte Ereignisse, Pause, Rotation, Eingang öffnen und dauerhaft widerrufen", async ({
  page: p,
  request,
}, info) => {
  await login(p, "Lena");
  const { endpoint, token } = await register(p, "Sicherung");
  expect(await submit(request, endpoint, token, 1)).toBe(200);
  expect(await submit(request, endpoint, token, 1)).toBe(409);
  await button(p, "Verlauf").click();
  await expect(modal(p)).toContainText("#1 · In Chatbob zugestellt");
  await button(p, "Quelle öffnen").click();
  await button(p, "Pausieren").click();
  await expect(p.locator(".eventState")).toHaveText("Pausiert");
  expect(await submit(request, endpoint, token, 2)).toBe(409);
  await button(p, "Fortsetzen").click();
  await expect(p.locator(".eventState")).toHaveText("Aktiv");
  expect(await submit(request, endpoint, token, 2)).toBe(409);
  await p.getByText("Schlüssel verwalten", { exact: false }).click();
  await button(p, "Schlüssel wechseln").click();
  const replacement = await takeKey(p);
  expect(token !== replacement).toBe(true);
  expect(await submit(request, endpoint, token, 3)).toBe(401);
  expect(await submit(request, endpoint, replacement, 3)).toBe(200);
  await p.reload();
  await p.getByRole("button", { name: /^Benachrichtigungen 2/ }).click();
  await expect(modal(p).getByText(text, { exact: true })).toHaveCount(2);
  await modal(p).getByText(text, { exact: true }).first().click();
  await expect(p.locator(".eventLog [aria-current]")).toContainText(
    "#3 · In Chatbob zugestellt",
  );
  await expect(p.locator(".eventLog")).toContainText("#2 · Pausiert");
  await p.screenshot({ path: info.outputPath("events-history.png") });
  await button(p, "Änderungen").click();
  await expect(p.locator(".eventLog")).toContainText("Schlüssel gewechselt");
  await button(p, "Quelle öffnen").click();
  await expect(button(p, "Schlüssel anzeigen")).toHaveCount(0);
  await p.getByText("Schlüssel verwalten", { exact: false }).click();
  await button(p, "Quelle widerrufen").click();
  await expect(p.locator(".eventState")).toHaveText("Widerrufen");
  expect(await submit(request, endpoint, replacement, 4)).toBe(401);
  await expect(
    modal(p).getByRole("button", { name: "Fortsetzen" }),
  ).toHaveCount(0);
  await expect(p.locator(".eventAddress")).toHaveCount(0);
});

test("Mobil · eigene Quelle, Änderung und wirksames Eingangsbudget", async ({
  page: p,
  request,
}, info) => {
  await p.setViewportSize({ width: 360, height: 800 });
  await login(p, "Max");
  await expect(p.locator(".eventItem")).toHaveCount(0);
  const { endpoint, token } = await register(p, "Lokaler Status");
  await button(p, "Bearbeiten").click();
  await p
    .getByLabel("Feste Nachricht")
    .fill("Ein unabhängiger Status ist eingetroffen.");
  await p.getByLabel("Limit pro 24 h").fill("1");
  await button(p, "Änderungen speichern").click();
  await expect(p.locator(".eventPreview")).toContainText(
    "Ein unabhängiger Status",
  );
  await modal(p).getByText("Signatur und Anfrageformat").click();
  const overflows = await modal(p).evaluate(
    (el) => el.scrollWidth > el.clientWidth + 1,
  );
  expect(overflows).toBe(false);
  expect(await submit(request, endpoint, token, 1)).toBe(200);
  expect(await submit(request, endpoint, token, 2)).toBe(429);
  await button(p, "Verlauf").click();
  await expect(p.locator(".eventLog")).toContainText("Quellenlimit erreicht");
  await expect(p.locator(".eventLog")).toContainText("In Chatbob zugestellt");
  await p.screenshot({ path: info.outputPath("mobile-limit.png") });
  await p.keyboard.press("Escape");
  await expect(modal(p)).toHaveCount(0);
});

test("Wochenbeginn ändert nur die Anzeige, gespeicherte Tage behalten ihre Indizes", async ({
  page: p,
}) => {
  await login(p, "Ina", false);
  const taskTitle = "Wochentermine kontrollieren";
  await button(p, "Neue Aufgabe").click();
  await modal(p)
    .getByLabel("Woran möchtest du erinnert werden?")
    .fill(taskTitle);
  await modal(p).getByLabel("Wiederholung").selectOption("weekly");
  const names = [
    "Montag",
    "Dienstag",
    "Mittwoch",
    "Donnerstag",
    "Freitag",
    "Samstag",
    "Sonntag",
  ];
  const days = modal(p)
    .locator("label.check span")
    .filter({ hasText: new RegExp("^(" + names.join("|") + ")$") });
  await expect(days).toHaveText(["Sonntag", ...names.slice(0, 6)]);
  const selected = ["Sonntag", "Montag", "Mittwoch"];
  for (const name of selected)
    await modal(p).getByRole("checkbox", { name, exact: true }).check();
  await button(p, "Vorschau").click();
  await expect(modal(p).locator(".taskPreview")).toContainText(
    "Sonntag, Montag, Mittwoch",
  );
  const saved = p.waitForResponse(
    (response) => response.url().endsWith("/api/tasks/new") && response.ok(),
  );
  await button(p, "Zeitplan speichern").click();
  const result = await saved;
  expect(result.request().postDataJSON().schedule.weekdays).toEqual([0, 2, 6]);
  const { id } = await result.json();
  const savedDays = await p.evaluate(async (id) => {
    const r = await fetch("./api/tasks", { headers: { "X-Chatbob": "1" } });
    return (await r.json()).find((v: any) => v.id === id).schedule.weekdays;
  }, id);
  expect(savedDays).toEqual([0, 2, 6]);
  await expect(modal(p)).toHaveCount(0);
  const changed = await p.evaluate(async () => {
    const r = await fetch("./api/profile", {
      method: "PATCH",
      headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ startOfWeek: "monday" }),
    });
    return r.ok;
  });
  expect(changed).toBe(true);
  await p.reload();
  await button(p, "Aufgaben").first().click();
  await p.getByText(taskTitle, { exact: true }).first().click();
  await expect(days).toHaveText(names);
  for (const name of names)
    await expect(
      modal(p).getByRole("checkbox", { name, exact: true }),
    ).toBeChecked({ checked: selected.includes(name) });
  const preview = p.waitForResponse(
    (response) =>
      response.url().endsWith("/api/tasks/preview") && response.ok(),
  );
  await button(p, "Vorschau").click();
  expect((await preview).request().postDataJSON().schedule.weekdays).toEqual([
    0, 2, 6,
  ]);
  await expect(modal(p).locator(".taskPreview")).toContainText(
    "Montag, Mittwoch, Sonntag",
  );
});

import { test, expect, type Page } from "@playwright/test";
import { audit, composer, isolate } from "../accessibility/support";
import { login } from "../ui/support";
import { setup, start, status, burst, details, button } from "../voice/session";

const gate = "http://127.0.0.1:18462/";
const planned = (p: Page) =>
  p.getByRole("dialog", { name: "Erinnerung planen" });
const date = (p: Page) => planned(p).getByLabel("Beginn", { exact: true });
const timezone = (p: Page) =>
  planned(p).getByRole("combobox", { name: "Zeitzone", exact: true });
const title = (p: Page) => planned(p).getByLabel(/Woran möchtest du/);
const preview = (p: Page) =>
  planned(p).getByRole("button", { name: "Vorschau", exact: true });
const save = (p: Page) =>
  planned(p).getByRole("button", { name: "Zeitplan speichern", exact: true });
const fixed = new Date("2031-03-27T23:30:00Z");
async function count(p: Page) {
  const r = await p.request.get("./api/tasks", {
    headers: { "X-Chatbob": "1" },
  });
  expect(r.ok()).toBe(true);
  return (await r.json()).length as number;
}
async function compose(p: Page, request: string) {
  await composer(p).fill(request);
  await composer(p).press("Enter");
  await expect(planned(p)).toBeVisible();
}
async function tasks(p: Page) {
  const events: string[] = [];
  p.on("request", (r) => {
    const url = new URL(r.url());
    if (
      /^\/api\/(?:send|plan|voice\/tts|tasks\/new|memory\/new|task-channels\/challenge)$/.test(
        url.pathname,
      )
    )
      events.push(url.pathname);
  });
  return events;
}
test("Fünf Sprachbefehle trennen Gedächtnis, unklaren Termin, Dateiprüfung und privaten Einzeltermin", async ({
  page: p,
  request,
}) => {
  const events = await tasks(p);
  await setup(p);
  await button(p, "Neuer Chat").click();
  await p.clock.setFixedTime(fixed);
  await start(p, "Diktieren");
  await burst(p);
  await expect(composer(p)).toHaveValue(
    "Erinnere mich in 20 Minuten an die Kontrolle.",
  );
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect(events).toEqual([]);
  expect((await details(p)).active).toBe(0);
  await composer(p).fill("");
  await start(p);
  async function say() {
    if ((await details(p)).active === 0) {
      await expect(status(p)).toHaveText("Mikrofon aus");
      expect((await details(p)).tracks.every((x) => x === "ended")).toBe(true);
      await button(p, "Weiter zuhören").click();
    }
    await expect(status(p)).toHaveText("Höre zu");
    const stt = p.waitForResponse("**/api/voice/stt");
    await burst(p);
    expect((await stt).ok()).toBe(true);
    await expect.poll(async () => (await details(p)).active).toBe(0);
  }
  await say();
  const memory = p.getByRole("dialog", { name: "Gedächtnis", exact: true });
  await expect(memory.getByLabel(/Neue Erinnerungen/)).toHaveValue("off");
  await expect(
    memory.getByRole("button", { name: "Eintrag", exact: true }),
  ).toBeDisabled();
  await expect(planned(p)).toHaveCount(0);
  await memory.getByLabel(/Neue Erinnerungen/).selectOption("explicit");
  const suggestion = p.getByRole("dialog", { name: /Gedächtnis speichern/ });
  await expect(suggestion).toContainText("Erst beim Speichern");
  await expect(suggestion.getByLabel("Inhalt")).toHaveValue(/montags frei/);
  await expect(planned(p)).toHaveCount(0);
  expect(events).toEqual([]);
  await p.keyboard.press("Escape");
  await say();
  await expect(planned(p)).toContainText("Welche Uhrzeit");
  await expect(date(p)).toHaveValue("");
  await expect(preview(p)).toBeDisabled();
  await p.keyboard.press("Escape");
  await say();
  await expect(planned(p).getByLabel("Wiederholung")).toHaveValue("weekly");
  await expect(date(p)).toHaveValue("2031-03-28T18:30");
  await expect(planned(p).getByLabel(/Nur bei Dateiänderungen/)).toBeChecked();
  const source = planned(p).getByLabel(/Bezugsdatei/);
  await expect(source).toHaveValue("");
  await preview(p).click();
  await expect(source).toBeFocused();
  await expect(save(p)).toHaveCount(0);
  await p.keyboard.press("Escape");
  await say();
  await expect(title(p)).toHaveValue("den Bericht");
  await expect(timezone(p)).toHaveValue("America/New_York");
  await expect(date(p)).toHaveValue("2031-03-28T19:30");
  await expect(planned(p)).toContainText("Nur für diese Aufgabe");
  await expect(planned(p).getByLabel("Wiederholung")).toHaveValue("once");
  const plan = p.waitForResponse("**/api/tasks/preview");
  await preview(p).focus();
  await p.keyboard.down("Enter");
  const proposal = await (await plan).json();
  expect(proposal.next).toEqual([Date.parse("2031-03-28T23:30:00Z")]);
  await expect(planned(p)).toContainText("Ohne Modellaufruf");
  await expect(save(p)).toBeFocused();
  await audit(p, "Sprachauftrag in einer anderen Zeitzone");
  // The key pressed to open the preview remains down on a slow device.
  await p.keyboard.down("Enter");
  await p.keyboard.up("Enter");
  await expect(save(p)).toBeEnabled();
  expect(await count(p)).toBe(0);
  expect(events).toEqual([]);
  await save(p).press("Enter");
  await expect(planned(p)).toHaveCount(0);
  await expect(
    p.getByRole("region", { name: "Gespeicherte Aufgabe" }),
  ).toContainText("den Bericht");
  expect(await count(p)).toBe(1);
  expect(events).toEqual(["/api/tasks/new"]);
  const health = await (await request.get(gate + "checks")).json();
  expect(health.calls).toEqual(Array(5).fill("/v1/audio/transcriptions"));
  expect(health.peak).toBe(1);
  expect((await details(p)).active).toBe(0);
});
test("Unklare Zeitzonen, doppelte und fehlende Ortszeit erfordern eine sichtbare Entscheidung", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p, "Lena");
  await p.clock.setFixedTime(fixed);
  const events = await tasks(p);
  await compose(p, "Erinnere mich morgen um acht Uhr EST an die Abfahrt");
  await expect(planned(p)).toContainText("Welche Zeitzone");
  await expect(timezone(p)).toHaveValue("");
  await expect(date(p)).toHaveValue("");
  await expect(preview(p)).toBeDisabled();
  await p.keyboard.press("Escape");
  for (const [day, error, control, choice, expected] of [
    [
      "30. März",
      "Zeit existiert nicht",
      "Fehlende Uhrzeit",
      "next",
      "2031-03-30T01:30:00Z",
    ],
    [
      "26. Oktober",
      "Zeit ist doppeldeutig",
      "Doppelte Uhrzeit",
      "second",
      "2031-10-26T01:30:00Z",
    ],
  ]) {
    await compose(
      p,
      "Erinnere mich am " +
        day +
        " 2031 um halb drei Berliner Zeit an den Check",
    );
    await preview(p).click();
    await expect(planned(p)).toContainText(error);
    await expect(save(p)).toHaveCount(0);
    await planned(p).getByLabel(control).selectOption(choice);
    const plan = p.waitForResponse("**/api/tasks/preview");
    await preview(p).press("Enter");
    const result = await (await plan).json();
    expect(result.next).toEqual([Date.parse(expected)]);
    await expect(planned(p).locator(".taskPreview")).toContainText(
      "Zeitumstellung",
    );
    await expect(save(p)).toBeEnabled();
    await title(p).fill("Geänderte Benachrichtigung");
    await expect(save(p)).toHaveCount(0);
    await expect(preview(p)).toBeEnabled();
    await p.keyboard.press("Escape");
  }
  expect(events).toEqual([]);
  expect(await count(p)).toBe(0);
});

test("Ohne Textmodell und ohne Gedächtnisrecht bleibt die persönliche Terminplanung nutzbar", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p, "Lena");
  await p.route("**/api/boot", async (r) => {
    const response = await r.fetch(),
      payload = await response.json();
    if (payload.user)
      payload.user.rights = payload.user.rights.filter(
        (name: string) => name !== "memory",
      );
    await r.fulfill({ response, json: payload });
  });
  await p.route("**/api/catalog", async (r) => {
    const response = await r.fetch(),
      payload = await response.json();
    await r.fulfill({ response, json: { ...payload, models: [] } });
  });
  await p.reload();
  await p.clock.setFixedTime(fixed);
  await p.setViewportSize({ width: 375, height: 720 });
  const events = await tasks(p);
  await expect(p.locator(".noModel")).toContainText("Kein Modell");
  await composer(p).fill("Merk dir, dass ich montags frei habe");
  await composer(p).press("Enter");
  await expect(p.getByRole("alert")).toContainText(
    "Gedächtnis nicht freigeschaltet",
  );
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await compose(
    p,
    "Erinnere mich in einer Stunde und zwanzig Minuten an die Kontrolle",
  );
  await expect(date(p)).toHaveValue("2031-03-28T01:50");
  await preview(p).click();
  await expect(save(p)).toBeVisible();
  const overview = planned(p).locator(".taskPreview");
  await expect(overview).toContainText("Lena");
  await expect(overview).toContainText("Ohne Modellaufruf");
  await expect(overview).not.toContainText("Ada");
  expect(
    await planned(p).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await p.keyboard.press("Escape");
  await expect(p.getByRole("alert")).toHaveCount(0);
  expect(events).toEqual([]);
  expect(await count(p)).toBe(0);
});

test("Die fehlende Aufgabenberechtigung sperrt keine anderen lokalen Befehle", async ({
  page: p,
}) => {
  await isolate(p);
  await p.route("**/api/boot", async (r) => {
    const response = await r.fetch(),
      payload = await response.json();
    if (payload.user) {
      payload.user.rights = payload.user.rights.filter(
        (name: string) => name !== "tasks",
      );
      payload.user.prefs.memoryMode = "off";
    }
    await r.fulfill({ response, json: payload });
  });
  await login(p);
  await button(p, "Neuer Chat").click();
  const events = await tasks(p);
  const text = "Erinnere mich um viertel vor sieben an den Termin";
  await composer(p).fill(text);
  await composer(p).press("Enter");
  await expect(p.getByRole("alert")).toContainText(
    "Aufgaben nicht freigeschaltet",
  );
  await expect(composer(p)).toHaveValue(text);
  await expect(planned(p)).toHaveCount(0);
  await composer(p).fill("Merk dir, dass ich dienstags frei habe");
  await composer(p).press("Enter");
  await expect(
    p.getByRole("dialog", { name: "Gedächtnis", exact: true }),
  ).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(p.getByRole("alert")).toHaveCount(0);
  expect(events).toEqual([]);
});

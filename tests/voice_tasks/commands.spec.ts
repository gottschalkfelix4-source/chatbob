import { test, expect, type Page } from "@playwright/test";
import { audit } from "../accessibility/support";
import { addChatFiles, attachedInChat } from "../chatAttachment";
import {
  setup,
  start,
  button,
  status,
  burst,
  details,
  question,
} from "../voice/session";

const headers = { "X-Chatbob": "1" };
const dialog = (p: Page, name: string) =>
  p.getByRole("dialog", { name, exact: true });
const base = new Date("2031-03-26T13:00:00Z");
const api = "/api/";
const tasks = async (p: Page) =>
  await (await p.request.get(api + "tasks", { headers })).json();
const card = (p: Page) =>
  p.getByRole("region", { name: "Gespeicherte Aufgabe" });
async function login(p: Page) {
  await setup(p);
  await p.clock.setFixedTime(base);
  await button(p, "Neuer Chat").click();
}
async function phrase(p: Page, title: string, compact = false) {
  await start(p, "Sprachchat", compact ? "compact" : "focus");
  await burst(p);
  const target = dialog(p, title);
  await expect(target).toBeVisible();
  expect((await details(p)).tracks.every((x) => x === "ended")).toBe(true);
  return target;
}
async function save(p: Page) {
  await button(p, "Vorschau").click();
  await button(p, "Zeitplan speichern").click();
  await expect(card(p)).toBeVisible();
}

test("T19/T20 · Freitagskontrolle per Sprache, Termin vorziehen, Titel ändern und Quelle vor dem ersten Lauf aktualisieren", async ({
  page: p,
  request,
}) => {
  const writes: string[] = [];
  p.on("request", (r) => {
    const url = new URL(r.url());
    if (
      (r.method() === "PUT" && !url.pathname.startsWith("/api/drafts/")) ||
      url.pathname.includes("/move/confirm") ||
      /\/api\/(plan|send)$/.test(url.pathname)
    )
      writes.push(url.pathname);
  });
  await login(p);
  for (const name of ["Anderes.txt", "Kosten.txt"]) {
    await addChatFiles(p, {
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name + " Ursprungsfassung."),
    });
    await attachedInChat(p, name);
  }
  const plan = await phrase(p, "Erinnerung planen", true);
  await expect(plan.getByLabel("Wiederholung")).toHaveValue("weekly");
  await expect(plan.getByLabel("Beginn", { exact: true })).toHaveValue(
    "2031-03-28T09:00",
  );
  await expect(plan.getByLabel(/Nur bei Dateiänderungen/)).toBeChecked();
  const pick = plan.getByRole("combobox", { name: "Bezugsdatei", exact: true });
  await expect(pick.locator("option:checked")).toHaveText("Kosten.txt");
  const source = await pick.inputValue();
  await plan.getByLabel(/Woran möchtest du/).fill("den Kostenbericht");
  await button(p, "Vorschau").click();
  await expect(plan.locator(".taskPreview")).toContainText("Kosten.txt · v1");
  await expect(plan.locator(".taskPreview")).not.toContainText("Anderes.txt");
  expect(writes).toEqual([]);
  await button(p, "Zeitplan speichern").click();
  await expect(card(p)).toContainText("Kostenbericht");
  const [saved] = await tasks(p);
  expect(saved).toMatchObject({
    rev: 1,
    source,
    next: Date.parse("2031-03-28T08:00:00Z"),
  });
  await button(p, "Neuer Chat").click();
  const move = await phrase(p, "Termin verschieben");
  await expect(move.getByLabel("Neuer Termin", { exact: true })).toHaveValue(
    "2031-03-27T17:30",
  );
  await button(p, "Vorschau").click();
  await expect(move.locator(".taskPreview")).toContainText(
    "Danach wie geplant",
  );
  await expect(move.locator(".taskPreview")).toContainText("Kosten.txt · v1");
  await audit(p, "Sprachlich verschobene Prüfung");
  await move
    .getByLabel("Neuer Termin", { exact: true })
    .fill("2031-03-27T17:45");
  await expect(move.locator(".taskPreview")).toHaveCount(0);
  expect(writes).toEqual(["/api/tasks/new"]);
  await button(p, "Vorschau").click();
  await move
    .getByRole("button", { name: "Termin verschieben", exact: true })
    .click();
  await expect(card(p)).toBeVisible();
  const [changed] = await tasks(p);
  expect(changed).toMatchObject({
    id: saved.id,
    rev: 2,
    next: Date.parse("2031-03-27T16:45:00Z"),
  });
  await button(p, "Neuer Chat").click();
  const edit = await phrase(p, "Aufgabe bearbeiten");
  await edit.getByLabel(/Woran möchtest du/).fill("Kostenbericht prüfen");
  await save(p);
  const [edited] = await tasks(p);
  expect(edited).toMatchObject({
    id: saved.id,
    rev: 3,
    next: changed.next,
    title: "Kostenbericht prüfen",
  });
  expect(edited.versions.map((x: any) => x.action)).toEqual([
    "edit",
    "move",
    "create",
  ]);
  expect(writes).toEqual([
    "/api/tasks/new",
    "/api/tasks/" + saved.id + "/move/confirm",
    "/api/tasks/" + saved.id,
  ]);
  const check = await request.get("http://127.0.0.1:18475/checks");
  expect(await check.json()).toEqual({
    calls: Array(3).fill("/v1/audio/transcriptions"),
    peak: 1,
  });
  const result = await p.request.post(api + "files/" + source + "/commit", {
    headers,
    data: {
      base: 1,
      changes: [{ target: "text", value: "Stand zwei" }],
      ack: true,
    },
  });
  expect(result.ok(), await result.text()).toBe(true);
  expect(
    (
      await p.request.post(api + "tasks/" + saved.id + "/now", {
        headers,
        data: { rev: 3 },
      })
    ).ok(),
  ).toBe(true);
  const notes = await (
    await p.request.get(api + "notifications", { headers })
  ).json();
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({
    source,
    sourceRev: 2,
    text: "Kostenbericht prüfen",
  });
  expect((await tasks(p))[0].next).toBe(changed.next);
  expect(
    (
      await request.post(api + "login", {
        headers,
        data: { email: "berta@example.test", password: "Test only! local 390" },
      })
    ).ok(),
  ).toBe(true);
  expect(
    await (await request.get(api + "notifications", { headers })).json(),
  ).toEqual([]);
  expect(await (await request.get(api + "tasks", { headers })).json()).toEqual(
    [],
  );
  expect((await details(p)).active).toBe(0);
});

test("Zwei Dateien, kein geratenes Ziel und kein unbemerkter Neustart nach Abbrechen", async ({
  page: p,
}) => {
  await login(p);
  for (const name of ["Alpha.txt", "Beta.txt"]) {
    await addChatFiles(p, {
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Probe " + name),
    });
    await attachedInChat(p, name);
  }
  let recognized = 0;
  await p.route("**/api/voice/stt", (r) => {
    recognized++;
    return r.fulfill({
      json: {
        text: "Prüfe jeden Freitag, ob sich die Quelle geändert hat, und melde dich nur bei Änderungen.",
      },
    });
  });
  const modal = await phrase(p, "Erinnerung planen", true);
  await expect(modal).toContainText("Mehrere Dateien");
  await expect(modal).toContainText("09:00 Uhr ist ein Vorschlag");
  await expect(
    modal.getByRole("combobox", { name: "Bezugsdatei", exact: true }),
  ).toHaveValue("");
  await button(p, "Vorschau").click();
  await expect(
    modal.getByRole("combobox", { name: "Bezugsdatei", exact: true }),
  ).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(status(p)).toHaveText("Mikrofon aus");
  expect(await details(p)).toMatchObject({
    asked: 1,
    tracks: ["ended"],
    active: 0,
  });
  await button(p, "Weiter zuhören").click();
  await expect(status(p)).toHaveText("Höre zu");
  expect(await details(p)).toMatchObject({
    asked: 2,
    tracks: ["ended", "live"],
    active: 1,
  });
  await button(p, "Auflegen").click();
  expect(await details(p)).toMatchObject({
    asked: 2,
    tracks: ["ended", "ended"],
    active: 0,
  });
  expect(recognized).toBe(1);
});
test("Mobile · identische Titel benötigen Auswahl, nach Vorschau nur den gewählten Termin verschieben", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 720 });
  await setup(p);
  await p.clock.setFixedTime(base);
  const ids: string[] = [];
  for (const time of ["09:15", "10:30"]) {
    const data = {
      title: "Abgabe",
      schedule: { start: "2031-03-28T" + time, zone: "Europe/Berlin" },
    };
    const preview = await (
      await p.request.post(api + "tasks/preview", { data, headers })
    ).json();
    const item = await (
      await p.request.put(api + "tasks/new", {
        headers,
        data: { ...data, preview: preview.preview },
      })
    ).json();
    ids.push(item.id);
  }
  await question(p).fill(
    "Verschiebe die Erinnerung an die Abgabe um 15 Minuten",
  );
  await question(p).press("Enter");
  const target = dialog(p, "Termin verschieben");
  const select = target.getByLabel(/Aufgabe auswählen/);
  await expect(select).toHaveValue("");
  await expect(button(p, "Vorschau")).toHaveCount(0);
  await select.selectOption(ids[1]);
  await expect(target.getByLabel("Neuer Termin", { exact: true })).toHaveValue(
    "2031-03-28T10:45",
  );
  await button(p, "Vorschau").click();
  await audit(p, "Mobil · Korrektur eines eindeutigen Termins");
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await target
    .getByRole("button", { name: "Termin verschieben", exact: true })
    .click();
  await expect(card(p)).toContainText("Abgabe");
  const rows = await tasks(p);
  expect(rows.find((a: any) => a.id === ids[0]).rev).toBe(1);
  expect(rows.find((a: any) => a.id === ids[1]).rev).toBe(2);
  await card(p).getByRole("button", { name: "Verschieben" }).click();
  await expect(target).toBeVisible();
  await expect(target.getByLabel("Neuer Termin", { exact: true })).toHaveValue(
    "2031-03-28T10:45",
  );
  await button(p, "1 Stunde später").click();
  await expect(target.getByLabel("Neuer Termin", { exact: true })).toHaveValue(
    "2031-03-28T11:45",
  );
  await button(p, "Abbrechen").click();
  expect((await tasks(p)).find((a: any) => a.id === ids[1]).rev).toBe(2);
});

test("Einmalige Prüfung · Änderungen an Datei und Termin zwischen zwei Vorschauen werden nicht überschrieben", async ({
  page: p,
  request,
}) => {
  await login(p);
  const second = await request.post(api + "login", {
    headers,
    data: { email: "admin@example.test", password: "Test only! local 390" },
  });
  expect(second.ok()).toBe(true);
  const name = "Pruefstand.txt";
  await addChatFiles(p, {
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("Erster Stand"),
  });
  await attachedInChat(p, name);
  await question(p).fill(
    "Prüfe morgen um zehn Uhr, ob sich die Datei Pruefstand.txt geändert hat.",
  );
  await question(p).press("Enter");
  const plan = dialog(p, "Erinnerung planen");
  await expect(plan.getByLabel("Wiederholung")).toHaveValue("once");
  await expect(plan.getByLabel("Beginn", { exact: true })).toHaveValue(
    "2031-03-27T10:00",
  );
  await expect(plan.getByLabel(/Nur bei Dateiänderungen/)).toBeChecked();
  const source = await plan
    .getByRole("combobox", { name: "Bezugsdatei", exact: true })
    .inputValue();
  await plan.getByLabel(/Woran möchtest du/).fill("Preisliste prüfen");
  const check = button(p, "Vorschau"),
    confirm = button(p, "Zeitplan speichern");
  await check.click();
  await expect(plan.locator(".taskPreview")).toContainText(name + " · v1");
  const change = await request.post(api + "files/" + source + "/commit", {
    headers,
    data: {
      base: 1,
      changes: [{ target: "text", value: "Zweiter Stand" }],
      ack: true,
    },
  });
  expect(change.ok(), await change.text()).toBe(true);
  const stale = p.waitForResponse(
    (r) => r.url().endsWith("/api/tasks/new") && r.request().method() === "PUT",
  );
  await confirm.click();
  expect((await stale).status()).toBe(428);
  await expect(confirm).toHaveCount(0);
  await expect(plan.getByRole("alert")).toBeVisible();
  expect((await tasks(p)).filter((a: any) => a.source === source)).toEqual([]);
  await check.click();
  await expect(plan.locator(".taskPreview")).toContainText(name + " · v2");
  await confirm.click();
  await expect(card(p)).toContainText(name + " · v2 · Nur bei Änderungen");
  const saved = (await tasks(p)).find((a: any) => a.source === source);
  expect(saved).toMatchObject({
    rev: 1,
    next: Date.parse("2031-03-27T09:00:00Z"),
    schedule: { changesOnly: true, repeat: "once" },
  });
  await card(p).getByRole("button", { name: "Bearbeiten" }).click();
  const edit = dialog(p, "Aufgabe bearbeiten");
  const title = edit.getByLabel(/Woran möchtest du/);
  await title.fill("Änderung im ersten Fenster");
  const { id, rev, schedule } = saved;
  const data = {
    id,
    rev,
    schedule,
    source,
    title: "Neuer Stand im zweiten Fenster",
  };
  const preview = await (
    await request.post(api + "tasks/preview", { data, headers })
  ).json();
  const otherSession = await p.request.put(api + "tasks/" + id, {
    data: { ...data, preview: preview.preview },
    headers,
  });
  expect(otherSession.status()).toBe(428);
  const update = await request.put(api + "tasks/" + id, {
    data: { ...data, preview: preview.preview },
    headers,
  });
  expect(update.ok(), await update.text()).toBe(true);
  await check.click();
  await expect(edit.getByRole("alert")).toContainText(
    "zwischenzeitlich geändert",
  );
  await expect(title).toHaveValue("Änderung im ersten Fenster");
  await button(p, "Änderungen verwerfen und aktuellen Stand laden").click();
  await expect(title).toHaveValue(data.title);
  await expect(edit.getByRole("alert")).toHaveCount(0);
  await button(p, "Abbrechen").click();
  expect((await tasks(p)).find((a: any) => a.id === id)).toMatchObject({
    rev: 2,
    title: data.title,
  });
  expect((await details(p)).asked).toBe(0);
});

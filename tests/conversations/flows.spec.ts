import { test, expect, type Page, type Route } from "@playwright/test";
import { login } from "../ui/support";
import {
  setup as voiceSetup,
  start as startVoice,
  burst,
  details,
} from "../voice/session";
import { audit, button, composer, isolate } from "../accessibility/support";

async function compare(p: Page) {
  await isolate(p);
  await login(p);
  await p.locator(".modelChoose").click();
  await button(p, "Alle Modelle & Vergleich").click();
  await p
    .getByRole("checkbox", { name: "Zwei bis vier Modelle vergleichen" })
    .check();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: /Kompakt/ })
    .first()
    .click();
  await button(p, "Vergleichen (2)").click();
  await expect(composer(p)).toBeEditable();
  await composer(p).fill("Vergleiche meine Ideen");
  await composer(p).press("Enter");
  await expect(button(p, "Hier weiterchatten")).toHaveCount(2);
  await expect(p.locator(".comparisonHeader")).toContainText(
    "Kosten unbekannt",
  );
  await expect(p.locator(".comparisonHeader")).toContainText("0,00031 EUR");
  const pair = p.locator(".comparison .reply");
  await expect(pair.first()).toContainText("Werkstatt ergibt 1.");
  await expect(pair.last()).toContainText("Kompakt ergibt 2.");
  const answer = (await pair.last().getAttribute("id"))!.slice(4);
  return answer;
}

test("T28 Wahl, Entwurf und Kosten bleiben beim Neuladen dem Zweig zugeordnet", async ({
  page: p,
}) => {
  const posts: string[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) posts.push(r.url());
  });
  const selected = await compare(p);
  await audit(p, "Aktiver Modellvergleich");
  await p.reload();
  await expect(button(p, "Hier weiterchatten")).toHaveCount(2);
  await expect(composer(p)).toBeEditable();
  await composer(p).fill("Einzige Antwort");
  await composer(p).press("Enter");
  await expect(p.getByText(/Wähle im Vergleich zuerst/)).toBeVisible();
  expect(posts).toHaveLength(1);
  await button(p, "Hier weiterchatten").last().click();
  await expect(p.locator(".reply")).toHaveCount(1);
  await expect(p.locator(".modelChoose")).toContainText("Kompakt");
  await expect(composer(p)).toHaveValue("Einzige Antwort");
  await expect.poll(() => p.url()).toContain(selected);
  await p.reload();
  await expect(p.locator(".modelChoose")).toContainText("Kompakt");
  await expect(button(p, "Vergleich erneut öffnen")).toBeVisible();
  await expect(composer(p)).toHaveValue("Einzige Antwort");
  const request = p.waitForRequest("**/api/send");
  await composer(p).press("Enter");
  const body = (await request).postDataJSON();
  expect(body.parent).toBe(selected);
  expect(body.models).toHaveLength(1);
  await expect(p.locator(".reply")).toHaveCount(2);
  await expect(p.locator(".reply").last()).toContainText("Kompakt ergibt 2.");
  expect(posts).toHaveLength(2);
});

test("T28 Mobil • Einzelne Regenerierung wird nie Teil des vorherigen Vergleichs", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 375, height: 790 });
  await compare(p);
  await p.locator(".comparisonLinks button").last().click();
  await expect(p.locator(".comparison .reply").last()).toBeFocused();
  await expect(p.locator(".comparison .reply").last()).toBeInViewport();
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await button(p, "Hier weiterchatten").last().click();
  await expect(p.locator(".reply")).toHaveCount(1);
  const retry = p.waitForRequest("**/api/send");
  await p
    .locator(".reply")
    .getByRole("button", { name: "Erneut erzeugen", exact: true })
    .click();
  const body = (await retry).postDataJSON();
  expect(body.regenerate).toBeTruthy();
  expect(body.models).toHaveLength(1);
  await expect(p.locator(".reply")).toContainText("Kompakt ergibt 2.");
  await expect(p.locator(".reply")).toHaveCount(1);
  await expect(button(p, "Vergleich erneut öffnen")).toHaveCount(0);
  await button(p, "Vorheriger Zweig").click();
  await button(p, "Vergleich erneut öffnen").click();
  await expect(p.locator(".comparison .reply")).toHaveCount(2);
});

test("T28 Modell nach der Auswahl entzogen • bewusste Alternative erforderlich", async ({
  page: p,
}) => {
  await compare(p);
  await button(p, "Hier weiterchatten").last().click();
  await expect(button(p, "Vergleich erneut öffnen")).toBeVisible();
  let release!: () => void;
  const pending = new Promise<void>((ready) => {
    release = ready;
  });
  let calls = 0;
  await p.route("**/api/catalog", async (r) => {
    if (++calls === 1) {
      await pending;
      await r.fulfill({
        status: 503,
        json: { detail: "Katalog vorübergehend nicht erreichbar." },
      });
      return;
    }
    const response = await r.fetch(),
      body = await response.json();
    body.models = body.models.filter(
      (m: { name: string }) => m.name !== "Kompakt",
    );
    await r.fulfill({ response, json: body });
  });
  const header = p.locator(".comparisonHeader");
  const revoked = p.getByText("Das bisherige Modell ist nicht mehr verfügbar.");
  const regenerate = p
    .locator(".comparison")
    .getByRole("button", { name: "Erneut erzeugen", exact: true });
  try {
    await p.reload();
    await expect(header.getByRole("status")).toContainText(
      "Verfügbare Modelle",
    );
    await expect(revoked).toHaveCount(0);
    await expect(p.locator(".comparisonChoice button")).toHaveCount(0);
    await expect(regenerate).toHaveCount(0);
  } finally {
    release();
  }
  await expect(header.getByRole("alert")).toBeVisible();
  await expect(revoked).toHaveCount(0);
  await expect(p.locator(".comparisonChoice button")).toHaveCount(0);
  await expect(regenerate).toHaveCount(0);
  await header.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(
    p.getByText("Das bisherige Modell ist nicht mehr verfügbar."),
  ).toBeVisible();
  expect(calls).toBe(2);
  await expect(regenerate).toHaveCount(1);
  await expect(button(p, "Hier weiterchatten")).toHaveCount(1);
  await expect(button(p, "Mit Werkstatt weiterchatten")).toHaveCount(1);
  await button(p, "Mit Werkstatt weiterchatten").click();
  await expect(p.locator(".modelChoose")).toContainText("Werkstatt");
  await expect(p.locator(".reply")).toContainText("Kompakt ergibt 2.");
});

async function team(p: Page) {
  await isolate(p);
  await login(p, "Lena");
  await button(p, "Projekte").click();
  await p
    .locator(".dataList .entry")
    .getByRole("button", { name: /Expedition/ })
    .click();
  await button(p, "Basislager").click();
  await expect(p.locator(".teamHead")).toContainText("Basislager");
  await expect(p.getByRole("log")).toHaveAttribute("aria-live", "off");
  return p.getByLabel("Nachricht an die Gruppe");
}

async function lost(route: Route) {
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  await route.abort("failed");
}

test("T18 Verlorene Empfangsbestätigung • ein Beitrag, eine kontrollierte Prüfung", async ({
  page: p,
}) => {
  const input = await team(p);
  let posts = 0,
    receipts = 0;
  await p.route("**/api/team/*/messages", async (r) => {
    posts++;
    await lost(r);
  });
  await p.route("**/api/team/*/receipt", async (r) => {
    receipts++;
    if (receipts === 1) await r.abort("failed");
    else await r.continue();
  });
  await input.fill("Kurzbesprechung");
  await input.press("Enter");
  await expect(input).toHaveValue("Kurzbesprechung\n");
  expect(posts).toBe(0);
  await input.press("Control+Enter");
  await expect(button(p, "Zustellung prüfen")).toBeEnabled();
  await expect(input).not.toBeEditable();
  await button(p, "Zustellung prüfen").click();
  await expect(input).toHaveValue("");
  await expect(
    p.locator(".teamHuman").getByText("Kurzbesprechung", { exact: true }),
  ).toHaveCount(1);
  expect(posts).toBe(1);
  expect(receipts).toBe(2);
});

test("Erwähnung nur im aktiven Projekt, sichtbar für die Gruppe und ohne Modellaufruf", async ({
  page: p,
}) => {
  const input = await team(p);
  const posts: string[] = [];
  p.on("request", (r) => {
    if (/\/(plan|send|notify)$/.test(r.url())) posts.push(r.url());
  });
  await input.fill("@Mi");
  await expect(p.getByRole("option", { name: /Mira/ })).toBeVisible();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(p.locator(".teamRespond")).toContainText(
    "sichtbar für die ganze Gruppe",
  );
  await input.fill("Ist das der Endstand?");
  const saved = p.waitForRequest("**/api/team/*/messages");
  await button(p, "Beitrag senden").click();
  const body = (await saved).postDataJSON();
  expect(body.member).toMatchObject({
    name: "Mira",
    id: expect.stringMatching(/^[a-f0-9]{32}$/),
  });
  await expect(p.locator(".teamMention")).toHaveText("@Mira");
  expect(posts).toHaveLength(0);
});

test("T18 Nur nutzbare Projektdatei am @KI-Beitrag, keine automatische Wiederholung", async ({
  page: p,
}) => {
  const input = await team(p);
  await p.setViewportSize({ width: 375, height: 790 });
  await input.fill("@KI Was ist das Teamergebnis?");
  const source = p.getByLabel("Projektdatei für die Gruppe");
  await expect(source).toBeEnabled();
  await expect(source.locator("option")).toHaveCount(2);
  await expect(source).not.toContainText("privat.txt");
  await expect(source).not.toContainText("Ablage.txt");
  await source.selectOption({ label: "Befund.txt · v1" });
  await expect(p.locator(".teamSource")).toContainText(
    "Projektwissen ist aktiv",
  );
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await audit(p, "Projektdatei Mobil");
  const requests: Array<{
    files: { id: string; rev: number }[];
    noPersonal: boolean;
    continueFiles: boolean;
  }> = [];
  await p.route("**/api/send", async (route) => {
    requests.push(route.request().postDataJSON());
    await lost(route);
  });
  await button(p, "Modellanfrage prüfen").click();
  await expect(input).toHaveValue("");
  await expect(p.getByRole("log")).toContainText("Gruppenantwort 476.");
  expect(requests).toHaveLength(1);
  expect(requests[0].files).toHaveLength(1);
  expect(requests[0].files[0].rev).toBe(1);
  expect(requests[0].noPersonal).toBe(true);
  expect(requests[0].continueFiles).toBe(false);
  await p.locator(".teamFile").filter({ hasText: "Befund.txt" }).click();
  await expect(
    p.getByText("Teamergebnis 476", { exact: true }).first(),
  ).toBeVisible();
});

test("T18 Ein Hintergrundausfall behält den privaten Entwurf im Tab", async ({
  page: p,
}) => {
  const input = await team(p);
  const privateText = "Nur lokal eingegebener Entwurf";
  await input.fill(privateText);
  let offline = true;
  await p.route(/\/api\/team\/[0-9a-f]{32}$/, async (r) => {
    if (!offline) return r.continue();
    await r.fulfill({ status: 503, json: { detail: "Probeausfall" } });
  });
  await expect(p.getByText(/Dein Entwurf bleibt in diesem Tab/)).toBeVisible();
  await expect(p.locator(".teamFeed")).toHaveCount(0);
  offline = false;
  await expect(input).toHaveValue(privateText);
  expect(
    await p.evaluate(
      (text) =>
        [localStorage, sessionStorage].some((s) =>
          JSON.stringify(s).includes(text),
        ),
      privateText,
    ),
  ).toBe(false);
  await input.fill("");
});

test("Diktat mit Verbindungsabbruch findet den bestehenden Auftrag ohne weitere Aufnahme", async ({
  page: p,
}) => {
  await voiceSetup(p);
  let posts = 0,
    ack = 0;
  await p.route("**/api/voice/stt", (r) =>
    r.fulfill({ json: { text: "Nur ein Diktat" } }),
  );
  await p.route("**/api/send", async (r) => {
    posts++;
    await lost(r);
  });
  await p.route("**/api/chat/receipt", async (r) => {
    ack++;
    await r.continue();
  });
  await startVoice(p, "Diktieren");
  await burst(p);
  await expect(composer(p)).toHaveValue("Nur ein Diktat");
  await expect.poll(async () => (await details(p)).tracks).toEqual(["ended"]);
  await composer(p).press("Enter");
  await expect(p.locator(".reply")).toContainText("Werkstatt ergibt 1.");
  expect([posts, ack, (await details(p)).asked]).toEqual([1, 1, 1]);
});

test("Dateiauftrag nach zwei verlorenen Bestätigungen auch nach Reload wiederfinden", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  let posts = 0;
  await p.route("**/api/send", async (r) => {
    posts++;
    await lost(r);
  });
  await p.route("**/api/chat/receipt", (r) => r.abort("failed"), { times: 1 });
  await expect(composer(p)).toBeEditable();
  await composer(p).fill("Erstelle bitte eine DOCX-Datei mit den Ergebnissen");
  await composer(p).press("Enter");
  await expect(button(p, "Zustellung prüfen")).toBeEnabled();
  await expect(composer(p)).toHaveValue(/DOCX-Datei/);
  expect(
    await p.evaluate(() =>
      JSON.stringify(sessionStorage).includes("DOCX-Datei"),
    ),
  ).toBe(false);
  await p.reload();
  await expect(button(p, "Zustellung prüfen")).toBeEnabled();
  await button(p, "Zustellung prüfen").click();
  await expect(p.locator(".reply")).toHaveCount(1);
  await expect(p.locator(".reply")).toContainText(/docx/i);
  expect(posts).toBe(1);
  expect(
    await p.evaluate(() =>
      Object.keys(sessionStorage).filter((k) =>
        k.startsWith("chatbob.delivery."),
      ),
    ),
  ).toEqual([]);
});

test("Ausfall vor Eintritt in den Server behält Text und Auftragskennung bis zum bewussten Versuch", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  const keys: string[] = [];
  await p.route("**/api/send", async (r) => {
    keys.push(r.request().postDataJSON().request);
    if (keys.length === 1) return r.abort("failed");
    await r.continue();
  });
  await expect(composer(p)).toBeEditable();
  await composer(p).fill("Nur auf Wunsch erneut senden");
  await composer(p).press("Enter");
  await expect(p.getByText(/Bisher kein Eingang bestätigt/)).toBeVisible();
  await expect(composer(p)).toHaveValue("Nur auf Wunsch erneut senden");
  expect(keys).toHaveLength(1);
  await button(p, "Senden").click();
  await expect(p.locator(".reply")).toContainText("Werkstatt ergibt 1.");
  expect(keys).toEqual([keys[0], keys[0]]);
});

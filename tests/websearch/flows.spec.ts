import { test, expect, type Locator, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { addChatFiles, attachedInChat } from "../chatAttachment";
import { login } from "../ui/support";

const question = "Suche im Internet nach Stadtpark Neustadt";
const headers = { "X-Chatbob": "1" };
type Stage = "search" | "fetch" | "model" | "writing";
type Entry = {
  stage: string;
  query?: string;
  url?: string;
  during?: string;
  evidence?: boolean;
  fulltext?: boolean;
};

async function control(
  page: Page,
  action: "events" | "reset" | Stage = "events",
): Promise<Entry[]> {
  const result = await page.request.post("./api/__websearch/" + action, {
    headers,
  });
  expect(result.ok()).toBe(true);
  return result.json();
}

async function begin(page: Page, user = "Lena") {
  const blocked: string[] = [];
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin ===
      "http://127.0.0.1:" +
        Number(process.env.PLAYWRIGHT_WEBSEARCH_PORT || "18449")
    )
      return route.continue();
    blocked.push(url.hostname);
    return route.abort();
  });
  await login(page, user);
  await control(page, "reset");
  const response = await page.request.get("./api/catalog", { headers });
  expect(response.ok()).toBe(true);
  const catalog = await response.json();
  expect(catalog.models).toHaveLength(1);
  expect(catalog.models[0]).toMatchObject({ name: "Kompakt", external: false });
  if (user === "Lena")
    expect(catalog.services.search).toMatchObject({ builtin: true });
  else expect(catalog.services.search).toBeUndefined();
  return blocked;
}

async function ask(page: Page, text: string) {
  const before = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/plan",
    { timeout: 8500 },
  );
  const sent = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/send",
    { timeout: 10000 },
  );
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(text);
  await input.press("Enter");
  // No dialog interaction. A wrongly requested confirmation cannot pass this step.
  const [preview, response] = await Promise.all([before, sent]);
  expect(preview.status()).toBe(200);
  expect(response.status()).toBe(200);
  const plan = await preview.json();
  expect(preview.request().postDataJSON().web).toBe("auto");
  if (plan.search) {
    // The usual signed approval still binds this run to the original plan.
    // A quick search skips only the second user interaction.
    expect(plan.search).toMatchObject({ builtin: true, quick: true });
    expect(plan.consent).toBe(true);
    expect(response.request().postDataJSON().approval === plan.approval).toBe(
      true,
    );
  } else expect(plan.consent).toBe(false);
  await expect(page.locator(".transfer")).toHaveCount(0);
  const result = await response.json();
  expect(result.answers).toHaveLength(1);
  return {
    plan,
    chat: result.chat as string,
    answer: result.answers[0] as string,
  };
}

async function animated(node: Locator) {
  await expect
    .poll(() =>
      node.evaluate(async (el) => {
        const active = el
          .getAnimations({ subtree: true })
          .filter((a) => a.playState === "running");
        const previous = active.map((a) => Number(a.currentTime));
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return active.some(
          (a, i) =>
            a.playState === "running" && Number(a.currentTime) > previous[i],
        );
      }),
    )
    .toBe(true);
}

async function phase(page: Page, name: string, text: string, reduced = false) {
  const status = page.locator(
    '.answerActivity[role="status"][data-phase="' + name + '"]',
  );
  await expect(status).toBeVisible();
  const label = status.locator(".answerActivityLabel");
  const icon = status.locator(".answerActivityIcon");
  await expect(label).toContainText(text);
  await expect(icon).toBeVisible();
  if (reduced) {
    expect(
      await status.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter((a) => a.playState === "running").length,
      ),
    ).toBe(0);
  } else {
    await animated(label);
    await animated(icon);
  }
  return status;
}

async function answerState(page: Page, run: { chat: string; answer: string }) {
  const response = await page.request.get("./api/chats/" + run.chat, {
    headers,
  });
  expect(response.ok()).toBe(true);
  const data = await response.json();
  return data.messages.find((m: { id: string }) => m.id === run.answer);
}

test("Standardkatalog und normale Frage bleiben ohne Webabruf", async ({
  page,
}) => {
  const blocked = await begin(page);
  const run = await ask(page, "Was ist zwei plus zwei?");
  expect(run.plan.search).toBeFalsy();
  await phase(page, "thinking", "Denke nach");
  expect(await control(page)).toEqual([
    { stage: "model", evidence: false, fulltext: false },
  ]);
  await control(page, "model");
  await expect(page.locator(".reply").last()).toContainText("Vier");
  await control(page, "writing");
  await expect(page.locator(".reply").last()).toContainText(
    "Vier ist die Summe.",
  );
  await expect(page.locator(".answerActivity")).toHaveCount(0);
  expect((await control(page)).map((e) => e.stage)).toEqual([
    "model",
    "writing",
    "done",
  ]);
  expect(blocked).toEqual([]);
});

test("Explizite Webfrage startet automatisch, animiert Suche und Seitenabruf und nennt die Originalquelle", async ({
  page,
}) => {
  const blocked = await begin(page);
  const run = await ask(page, question);
  expect(run.plan.search).toBeTruthy();
  const search = await phase(page, "search", "Durchsuche das Web");
  await expect(search).not.toContainText("Stadtpark");
  const first = await control(page);
  expect(first).toHaveLength(1);
  expect(first[0].stage).toBe("search");
  expect(first[0].query).toMatch(/^stadtpark neustadt$/i);
  await page.screenshot({ path: ".local/websearch/search.png" });
  await control(page, "search");
  const fetch = await phase(page, "fetch", "Lade Webseite");
  await expect(fetch.locator(".answerActivityHost")).toHaveText(
    "stadt.neustadt.example.org",
  );
  await expect(fetch).not.toContainText("https://");
  const second = await control(page);
  expect(second.map((e) => e.stage)).toEqual(["search", "fetch"]);
  expect(second[1].url).toBe("https://stadt.neustadt.example.org/stadtpark");
  await page.screenshot({ path: ".local/websearch/fetch.png" });
  await control(page, "fetch");
  await phase(page, "analyze", "Werte Quellen aus");
  expect((await control(page)).at(-1)).toMatchObject({
    stage: "model",
    evidence: true,
    fulltext: true,
  });
  await control(page, "model");
  await expect(page.locator(".reply").last()).toContainText("Der Stadtpark");
  await control(page, "writing");
  await expect(page.locator(".reply").last()).toContainText(
    "sieben blaue Bänke",
  );
  await expect(page.locator(".answerActivity")).toHaveCount(0);
  const answer = await answerState(page, run);
  expect(answer.state).toBe("done");
  expect(answer.meta.sources).toHaveLength(1);
  expect(answer.meta.sources[0]).toMatchObject({
    kind: "fulltext",
    url: second[1].url,
  });
  await page.locator(".answerHistoryToggle").click();
  await expect(page.locator(".answerTimeline")).toContainText(
    "stadt.neustadt.example.org",
  );
  await page.getByRole("button", { name: "Quellen (1)", exact: true }).click();
  const source = page.getByRole("dialog").locator(".researchCitation");
  await expect(source).toContainText("Stadtpark am Schwanenteich");
  await expect(source).toContainText("Volltextauszug");
  await expect(source).toContainText("sieben blaue Bänke am Schwanenteich");
  await expect(source.locator("a")).toHaveAttribute("href", second[1].url!);
  expect((await control(page)).map((e) => e.stage)).toEqual([
    "search",
    "fetch",
    "model",
    "writing",
    "done",
  ]);
  expect(blocked).toEqual([]);
});

for (const stage of ["search", "fetch"] as const) {
  test(
    "Stopp beendet " +
      (stage === "search"
        ? "die Suche"
        : "den Seitenabruf bei reduzierter Bewegung") +
      " vor der Modellanfrage",
    async ({ page }) => {
      const reduced = stage === "fetch";
      if (reduced) {
        await page.setViewportSize({ width: 375, height: 760 });
        await page.emulateMedia({ reducedMotion: "reduce" });
      }
      const blocked = await begin(page);
      const run = await ask(page, question);
      await phase(page, "search", "Durchsuche das Web", reduced);
      if (reduced) {
        await control(page, "search");
        await phase(page, "fetch", "Lade Webseite", true);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(375);
        await page.screenshot({ path: ".local/websearch/mobile.png" });
      }
      const stop = page.getByRole("button", { name: "Stoppen", exact: true });
      const stopped = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/messages/" + run.answer + "/stop",
      );
      await stop.click();
      expect((await stopped).ok()).toBe(true);
      await expect(stop).toHaveCount(0);
      await expect(page.locator(".answerActivity")).toHaveCount(0);
      await expect
        .poll(async () => (await control(page)).at(-1))
        .toEqual({ stage: "cancelled", during: stage });
      const answer = await answerState(page, run);
      expect(answer.state).toBe("stopped");
      expect(answer.text).toBe("");
      expect((await control(page)).map((e) => e.stage)).toEqual(
        reduced ? ["search", "fetch", "cancelled"] : ["search", "cancelled"],
      );
      expect(blocked).toEqual([]);
    },
  );
}

test("Eine Recherche liefert eine Live-Vorschau und zwei eigenständig nutzbare Dateien", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1680, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const blocked = await begin(page);
  const run = await ask(
    page,
    question + " und erstelle Excel und PowerPoint mit Diagramm",
  );
  expect(run.plan.formats).toEqual(["xlsx", "pptx"]);
  expect(run.plan.search.queries).toEqual(["Stadtpark Neustadt"]);
  await control(page, "search");
  await control(page, "fetch");
  await control(page, "model");
  const draft = page.locator(".liveOfficeGrid");
  await expect(draft).toContainText("Schwanenteich");
  await expect(draft.locator("button")).toHaveCount(0);
  await page.screenshot({ path: ".local/websearch/draft.png" });
  await control(page, "writing");
  await expect(page.locator(".docHead")).toContainText(".xlsx");
  await expect(page.locator(".generatedDraft")).toHaveCount(0);
  const cards = page.locator(".generatedFiles .generatedFile");
  await expect(cards).toHaveCount(2);
  await expect(page.locator(".workGrid")).toContainText("Schwanenteich");
  await page.locator(".answerHistoryToggle").click();
  await expect(page.locator(".answerTimeline")).toContainText(
    "stadt.neustadt.example.org",
  );
  await page.screenshot({ path: ".local/websearch/multi.png" });
  await cards.last().locator(".generatedOpen, .fileLink").first().click();
  await expect(page.locator(".docHead:visible")).toContainText(".pptx");
  await expect(page.locator(".slideChartRow")).toHaveCount(3);
  await expect(page.locator(".slideChartRow").first()).toContainText(
    "Schwanenteich",
  );
  await page.screenshot({ path: ".local/websearch/slides.png" });
  const answer = await answerState(page, run);
  expect(answer.meta.outputs).toHaveLength(2);
  expect(answer.meta.draftPreview).toBeUndefined();
  expect((await control(page)).filter((e) => e.stage === "model")).toHaveLength(
    1,
  );
  expect(blocked).toEqual([]);
});

test("Ohne Webrecht fehlt der eingebaute Dienst im Katalog", async ({
  page,
}) => {
  const blocked = await begin(page, "Ben");
  expect(await control(page)).toEqual([]);
  expect(blocked).toEqual([]);
});

test("Privater Suchtext erfordert Freigabe und Abbrechen lässt den Entwurf unangetastet", async ({
  page,
}) => {
  const blocked = await begin(page);
  const input = page.getByLabel("Nachricht", { exact: true });
  const prompt =
    "Suche im Internet nach meiner privaten Reiseroute im Stadtpark Neustadt";
  let sent = 0;
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/send") sent++;
  });
  const preview = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/plan",
  );
  await input.fill(prompt);
  await input.press("Enter");
  const plan = await (await preview).json();
  expect(plan.search).toMatchObject({ builtin: true, quick: false });
  const confirm = page.getByRole("group", { name: "Websuche verwenden?" });
  await expect(confirm).toBeVisible();
  expect(await control(page)).toEqual([]);
  await confirm.getByRole("button", { name: "Abbrechen" }).click();
  await expect(input).toHaveValue(prompt);
  expect(sent).toBe(0);
  expect(await control(page)).toEqual([]);
  expect(blocked).toEqual([]);
});

test("Der aktuelle Dateistand bleibt ohne Suche und die nächste Webfrage mit Dateibezug wartet auf Freigabe", async ({
  page,
}) => {
  const blocked = await begin(page);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/send")
      sent.push(r.postDataJSON().text);
  });
  await addChatFiles(
    page,
    resolve(import.meta.dirname, "../fixtures/Kosten.xlsx"),
  );
  await attachedInChat(page, "Kosten.xlsx");
  const price = "Welche Menge steht im aktuellen Stand der Datei in B3?";
  const run = await ask(page, price);
  expect(run.plan.search).toBeFalsy();
  const file = run.plan.context.find(
    (item: { kind: string }) => item.kind === "file",
  );
  expect(file).toMatchObject({ name: "Kosten.xlsx", rev: 1 });
  await phase(page, "thinking", "Denke nach");
  await control(page, "model");
  await control(page, "writing");
  await expect
    .poll(async () => (await answerState(page, run)).state)
    .toBe("done");
  await expect(page.locator(".answerActivity")).toHaveCount(0);
  await expect(page.locator(".reply").last()).toContainText("Vier");
  const input = page.getByLabel("Nachricht", { exact: true });
  const preview = page.waitForResponse("**/api/plan");
  await input.fill(question);
  await input.press("Enter");
  const response = await preview;
  expect(response.request().postDataJSON().files).toEqual([]);
  expect(response.status()).toBe(200);
  const plan = await response.json();
  expect(plan.context).toContainEqual(
    expect.objectContaining({ id: file.id, rev: 1 }),
  );
  expect(plan.search).toMatchObject({ builtin: true, quick: false });
  const confirm = page.getByRole("group", { name: "Websuche verwenden?" });
  await expect(confirm).toBeVisible();
  expect(plan.search.sourceBytes).toBeLessThan(5450);
  expect(plan.search.sourceBytes).toBeGreaterThanOrEqual(1024);
  await expect(confirm.locator(".transferQueries bdi")).toHaveText(
    /^Stadtpark Neustadt$/i,
  );
  await expect(confirm.locator(".transferTargets")).toContainText(
    "html.duckduckgo.com",
  );
  await expect(confirm).toContainText(
    plan.search.sourceBytes.toLocaleString("de-DE") + " Bytes",
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(
    confirm.getByRole("button", { name: "Abbrechen" }),
  ).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.screenshot({ path: ".local/websearch/document-review.png" });
  await confirm.getByRole("button", { name: "Abbrechen" }).click();
  await expect(input).toHaveValue(question);
  expect(sent).toEqual([price]);
  expect((await control(page)).map((e) => e.stage)).toEqual([
    "model",
    "writing",
    "done",
  ]);
  expect(blocked).toEqual([]);
});

test("Ausdrücklicher Verzicht auf die Websuche bleibt auch bei Wetterfragen wirksam", async ({
  page,
}) => {
  const blocked = await begin(page);
  const run = await ask(page, "Erkläre das Wetter ohne Internet.");
  expect(run.plan.search).toBeFalsy();
  await phase(page, "thinking", "Denke nach");
  await control(page, "model");
  await control(page, "writing");
  await expect
    .poll(async () => (await answerState(page, run)).state)
    .toBe("done");
  expect((await control(page)).map((e) => e.stage)).toEqual([
    "model",
    "writing",
    "done",
  ]);
  expect(blocked).toEqual([]);
});

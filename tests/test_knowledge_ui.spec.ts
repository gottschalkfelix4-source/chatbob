import { test, expect, type Page } from "@playwright/test";
import { login } from "./research_ui_support";

const dialog = (p: Page) => p.getByRole("dialog");
test("Langer Treffer springt zur richtigen Textstelle der bestätigten Version", async ({
  page: p,
}) => {
  await login(p);
  const nav = (name: string) => p.getByRole("button", { name, exact: true });
  await nav("Entdecken").click();
  await nav("Wissen").click();
  await nav("Testabfrage").click();
  await dialog(p).getByLabel("Suchbegriffe").fill("Prüfpunkt");
  await button(p, "Testabfrage").click();
  const hit = dialog(p)
    .locator(".knowledgeHit")
    .filter({ hasText: "Prüfpunkt Süd 417." })
    .first();
  await expect(hit).toContainText(/Einsatz.txt · v1 · L2 · \d+–\d+/);
  const excerpt = await hit.locator("p").last().innerText();
  await hit.getByRole("button", { name: "Fundstelle öffnen" }).click();
  await expect(dialog(p)).toHaveCount(0);
  await expect(p.locator(".docHead")).toContainText("Quelle · v1");
  const marked = p.locator(".sourceText mark");
  await expect(marked).toHaveText(excerpt);
  await expect(marked).toBeInViewport();
  await expect(p.getByLabel("Text bearbeiten")).toHaveCount(0);
});
const button = (p: Page, name: string) =>
  dialog(p).getByRole("button", { name, exact: true });
async function layout(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await dialog(p).evaluateAll((els) =>
      els.every((el) => el.clientWidth >= el.scrollWidth - 1),
    ),
  ).toBe(true);
}
for (const width of [1440, 360]) {
  test(
    "Collection scope, file filter and reviewed index " + width,
    async ({ page: p }) => {
      const errors: string[] = [],
        requests: string[] = [];
      p.on("pageerror", (err) => errors.push(err.message));
      p.on("request", (req) => {
        if (req.url().includes("/api/knowledge/") && req.method() === "POST")
          requests.push(new URL(req.url()).pathname);
      });
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      if (width === 360)
        await p.getByRole("button", { name: /^Navigation( öffnen)?$/ }).click();
      await p.getByRole("button", { name: "Entdecken", exact: true }).click();
      await p.getByRole("button", { name: "Wissen", exact: true }).click();
      await p.getByRole("button", { name: "Testabfrage", exact: true }).click();
      await expect(dialog(p)).toContainText(
        "Nur für dich freigegebene Quellen",
      );
      await dialog(p)
        .getByText(/Quellen und Index/)
        .click();
      await dialog(p).getByLabel("Einsatz.txt", { exact: true }).uncheck();
      await button(p, "Volltextindex aufbauen").click();
      await expect(
        dialog(p).locator(".knowledgeSource").filter({ hasText: "Quartal.md" }),
      ).toContainText("Volltext · Aktuell");
      await dialog(p).getByLabel("Suchbegriffe").fill("Bericht");
      await button(p, "Testabfrage").click();
      await expect(dialog(p).locator(".knowledgeHit")).toHaveCount(1);
      await expect(dialog(p).locator(".knowledgeHit")).toContainText(
        "Logistik / Auslastung",
      );
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/knowledge-" + width + ".png",
      });
      await dialog(p)
        .getByLabel(/Embeddings/)
        .check();
      await button(p, "Vektorindex vorbereiten").click();
      await expect(dialog(p).locator(".knowledgeReview")).toContainText(
        "/v1/embeddings",
      );
      await expect(dialog(p).locator(".knowledgeReview")).not.toContainText(
        "Einsatz.txt",
      );
      expect(requests).toEqual([
        "/api/knowledge/rebuild",
        "/api/knowledge/query",
        "/api/knowledge/preview/rebuild",
      ]);
      await button(p, "Datenübermittlung bestätigen").click();
      await expect(
        dialog(p).locator(".knowledgeSource").filter({ hasText: "Quartal.md" }),
      ).toContainText("Vektoren · Aktuell");
      await dialog(p)
        .getByLabel(/Neusortierung/)
        .check();
      await button(p, "Testabfrage").click();
      await expect(dialog(p).locator(".knowledgeReview")).toContainText(
        "/v1/rerank",
      );
      await expect(dialog(p).locator(".knowledgeReview")).toContainText(
        "Nur die Frage.",
      );
      await layout(p);
      await button(p, "Datenübermittlung bestätigen").click();
      await expect(dialog(p).locator(".knowledgeHit").first()).toContainText(
        "Neusortierung",
      );
      await dialog(p)
        .getByRole("button", { name: "Im Chat verwenden" })
        .first()
        .click();
      await expect(p.getByLabel("Nachricht", { exact: true })).toBeVisible();
      await expect(p.locator(".chat")).toContainText("Quartal.md");
      expect(errors).toEqual([]);
    },
  );
}

async function corpus(p: Page, name: string) {
  const headers = { "X-Chatbob": "1" };
  const first = await p.request.post("/api/files", {
    headers,
    multipart: {
      file: {
        name: "Versand.md",
        mimeType: "text/markdown",
        buffer: Buffer.from(
          "# Süd\nGrüne Linie bestätigt.\nGrüne Linien bestätigt.",
        ),
      },
    },
  });
  const second = await p.request.post("/api/files", {
    headers,
    multipart: {
      file: {
        name: "Dienste.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Ort;Lieferfrist\nMünchen;7 Tage"),
      },
    },
  });
  expect(first.ok() && second.ok()).toBe(true);
  const md = await first.json(),
    csv = await second.json();
  const files = [md, csv].map((f) => ({ id: f.id, rev: 1 }));
  const collection = await p.request.post("/api/items", {
    headers,
    data: { kind: "collection", name, meta: { files } },
  });
  expect(collection.ok()).toBe(true);
  const { id } = await collection.json();
  const changed = await p.request.post("/api/files/" + md.id + "/commit", {
    headers,
    data: {
      base: 1,
      ack: true,
      changes: [{ target: "text", value: "# Süd\nGelbe Linie freigegeben." }],
    },
  });
  expect(changed.ok()).toBe(true);
  return { id, md, csv, headers };
}

for (const width of [1440, 360]) {
  test(
    "Historical source selection, lexical filters and revoked results " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.route("**/*", (route) => {
        if (new URL(route.request().url()).origin === "http://127.0.0.1:18183")
          return route.continue();
        errors.push("non-local request");
        return route.abort();
      });
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      const label = "Betrieb " + width;
      const fixture = await corpus(p, label);
      if (width === 360)
        await p
          .getByRole("button", { name: "Navigation öffnen", exact: true })
          .click();
      await p.getByRole("button", { name: "Entdecken", exact: true }).click();
      await p.getByRole("button", { name: "Wissen", exact: true }).click();
      await p
        .locator(".entry")
        .filter({ hasText: label })
        .getByRole("button", { name: "Testabfrage", exact: true })
        .click();
      const d = dialog(p),
        hits = d.locator(".knowledgeHit"),
        terms = d.getByLabel("Suchbegriffe");
      const mode = d.getByLabel("Suchmodus");
      await mode.selectOption("all");
      await terms.fill("Muenchen Frist");
      await terms.press("Enter");
      await expect(hits).toHaveCount(1);
      await expect(hits.first()).toContainText("Daten!B2");
      await expect(hits.first()).toContainText("7 Tage");
      await d.getByText(/Quellen und Index/).click();
      await d.getByLabel("Quellen nach Dateiname filtern").fill(".md");
      await d.getByRole("button", { name: /Nur angezeigte wählen/ }).click();
      await button(p, "Stand bei Aufnahme").click();
      await expect(d.getByLabel("Version von Versand.md")).toHaveValue("1");
      await expect(d).toContainText("Historische Fassungen ausgewählt · 1 / 1");
      await button(p, "Volltextindex aufbauen").click();
      await expect(d.locator(".knowledgeSource")).toContainText(
        "Volltext · Aktuell · v1",
      );
      await d.getByText(/Quellen und Index/).click();
      await mode.selectOption("phrase");
      await terms.fill("grüne Linie");
      await button(p, "Testabfrage").click();
      await expect(hits).toHaveCount(1);
      await expect(hits).toContainText("Historisch");
      await expect(hits).toContainText("Grüne Linie bestätigt.");
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/knowledge-history-" + width + ".png",
      });
      // Permission to the file remains. A concurrently removed reference still invalidates this exact result.
      const patch = await p.request.patch("/api/items/" + fixture.id, {
        headers: fixture.headers,
        data: { rev: 1, meta: { files: [{ id: fixture.csv.id, rev: 1 }] } },
      });
      expect(patch.ok()).toBe(true);
      const response = p.waitForResponse((r) =>
        r.url().endsWith("/knowledge/reference"),
      );
      await button(p, "Im Chat verwenden").click();
      expect((await response).status()).toBe(409);
      await expect(hits).toHaveCount(0);
      await expect(d).not.toContainText("Grüne Linie bestätigt.");
      await expect(d).toContainText("Sammlung zwischenzeitlich geändert");
      await expect(p.locator(".chat .filetag")).toHaveCount(0);
      expect(errors).toEqual([]);
    },
  );
}

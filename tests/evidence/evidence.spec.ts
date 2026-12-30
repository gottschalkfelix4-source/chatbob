import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { addChatFiles, attachedInChat } from "../chatAttachment";
import { login } from "../ui/support";

const dialog = (page: Page) => page.getByRole("dialog");
const input = (page: Page) => page.getByLabel("Nachricht", { exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function viewport(page: Page) {
  expect(
    await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
}

async function accessibility(page: Page) {
  const checks = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    checks.violations
      .filter((v) => ["serious", "critical"].includes(v.impact || ""))
      .map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => [n.target, n.failureSummary]),
      })),
  ).toEqual([]);
}

async function setup(page: Page, width: number) {
  await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
  const bad: string[] = [];
  page.on("pageerror", (e) => bad.push(e.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:18520") return route.continue();
    bad.push(url.hostname);
    return route.abort();
  });
  await login(page);
  return bad;
}

async function ask(page: Page, deep: boolean) {
  if (deep) await button(page, "Recherchieren").click();
  await input(page).fill(
    deep
      ? "Wie hoch ist der Anteil im Stadtpark?"
      : "Websuche Zweite Studie im Stadtpark",
  );
  await input(page).press("Enter");
  if (deep) {
    await page.getByLabel("Suchfrage 1").fill("Erste Messung");
    await page.getByLabel("Suchfrage 2").fill("Zweite Studie");
    await page.getByLabel("Suchfrage 3").fill("Dritt Archiv");
    await button(page, "Versand prüfen").click();
  }
  await page
    .locator(".transfer")
    .getByRole("button", { name: "Senden", exact: true })
    .click();
  await expect(page.locator(".reply .researchRef")).toHaveCount(5);
}

test("T22 · die fokussierte zweite Fundstelle bleibt beim Einblenden der Antwort bedienbar", async ({
  page,
}) => {
  const bad = await setup(page, 360);
  // Focus the second occurrence as soon as it exists, before the final
  // paragraphs have appeared. Do not repair a lost focus via locator.press.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const citation = document.querySelectorAll<HTMLButtonElement>(
        ".reply .researchRef",
      )[1];
      if (!citation) return;
      observer.disconnect();
      citation.focus();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await ask(page, true);
  await expect(page.locator(".reply .prose")).toContainText(
    "Für welchen Zeitraum gelten die Zahlen?",
  );
  const cite = page.locator(".reply .researchRef").nth(1);
  await expect(cite).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    dialog(page).locator(".researchCitation.selected .claimFocus"),
  ).toContainText("Der Eintritt beträgt 12,5 Euro.");
  await page.keyboard.press("Escape");
  await expect(cite).toBeFocused();
  expect(bad).toEqual([]);
});

for (const width of [1366, 360]) {
  test(
    "T22 · repeated inline references and comparison by passage " + width,
    async ({ page }, info) => {
      const bad = await setup(page, width);
      await ask(page, true);
      const cite = page.locator(".reply .researchRef").nth(1);
      await cite.focus();
      await cite.press("Enter");
      const sheet = dialog(page);
      const selected = sheet.locator(".researchCitation.selected");
      await expect(selected).toContainText("Gartenamt");
      await expect(selected).toContainText("2025-11-23 laut Originalseite");
      await expect(selected).toContainText(
        "Abweichendes Datum laut Suchdienst 2026-10-10",
      );
      await expect(selected.locator(".claimFocus")).toContainText(
        "Der Eintritt beträgt 12,5 Euro.",
      );
      await expect(selected.locator("mark")).toHaveText(
        "Am Südeingang beträgt der Eintritt 12,50 Euro.",
      );
      await expect(selected.locator("mark")).toBeInViewport();
      await expect(selected.locator("a")).toHaveAttribute(
        "href",
        "https://stadt.example/bericht",
      );
      await expect(selected.locator("a")).toHaveAttribute("rel", /noreferrer/);
      await expect(selected).toBeFocused();
      await viewport(page);
      await page.screenshot({
        animations: "disabled",
        path: info.outputPath("direct.png"),
      });
      await button(page, "Vorherige Textstelle").click();
      await expect(selected.locator("mark")).toContainText("41 Prozent");
      await button(page, "Alle Textstellen").click();
      await expect(sheet.getByText(/^Textstellen prüfen ·/)).toContainText(
        "4 von 5 mit Verweis",
      );
      await button(page, "Ohne Verweis (1)").click();
      await expect(sheet.locator(".claimRows li")).toHaveCount(1);
      await expect(sheet.locator(".claimRows")).toContainText(
        "Die Grünfläche soll wachsen.",
      );
      await button(page, "Zahlen prüfen (1)").click();
      await expect(sheet.locator(".claimRows")).toContainText(
        "Im zitierten Text nicht gefunden · 77 %",
      );
      await viewport(page);
      await page.screenshot({
        animations: "disabled",
        path: info.outputPath("checks.png"),
      });
      await accessibility(page);
      await sheet.locator(".claimRows button").click();
      await expect(selected).toContainText("58 Prozent");
      await expect(selected.locator(".claimFocus")).toContainText("77 %");
      await expect(selected.locator("mark")).toContainText("58 Prozent");
      await expect(selected.locator("mark")).toBeInViewport();
      await expect(selected).toBeInViewport();
      await button(page, "Nächste Textstelle").click();
      await expect(selected.locator(".claimFocus")).toContainText(
        "Die Angaben zum Anteil unterscheiden sich.",
      );
      await selected.locator(".citationLinks button").first().click();
      await expect(selected).toContainText("Parkbericht");
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(cite).toBeFocused();
      expect(bad).toEqual([]);
    },
  );

  test(
    "T22 · quick search distinguishes snippets and rechecks access " + width,
    async ({ page }, info) => {
      const bad = await setup(page, width);
      await ask(page, false);
      await button(page, "Quellen (3)").click();
      const sheet = dialog(page);
      await expect(sheet.locator(".researchCitation")).toHaveCount(3);
      await expect(sheet.locator(".researchCitation").first()).toContainText(
        "Suchauszug",
      );
      await expect(sheet.locator(".researchCitation").first()).toContainText(
        "laut Suchdienst",
      );
      await sheet.getByText(/^Textstellen prüfen ·/).click();
      await button(page, "Nur Suchauszug (4)").click();
      await expect(sheet.locator(".claimRows li")).toHaveCount(4);
      await viewport(page);
      await page.screenshot({
        animations: "disabled",
        path: info.outputPath("snippets.png"),
      });
      await page.keyboard.press("Escape");
      await page.route("**/api/research/*/evidence", (route) =>
        route.fulfill({
          status: 404,
          json: { detail: "Quelle nicht mehr verfügbar" },
        }),
      );
      await button(page, "Quellen (3)").click();
      await expect(sheet).toContainText("Quelle nicht mehr verfügbar");
      await expect(sheet.locator(".researchCitation")).toHaveCount(0);
      await expect(sheet).not.toContainText("Jahresbericht");
      await expect(button(page, "PDF")).toHaveCount(0);
      await page.unroute("**/api/research/*/evidence");
      await button(page, "Erneut prüfen").click();
      await expect(sheet).toContainText("Jahresbericht");
      expect(bad).toEqual([]);
    },
  );

  test(
    "T22 · original check requires review and keeps composer draft " + width,
    async ({ page }, info) => {
      const bad = await setup(page, width);
      await ask(page, false);
      await input(page).fill("Überlegte Folgefrage");
      await page.locator(".reply .researchRef").first().click();
      const sheet = dialog(page);
      const detail = sheet.locator(".readOriginal");
      await detail.locator("summary").click();
      await expect(detail).toContainText("robots.txt");
      await expect(detail).toContainText(
        "Im Stadtpark liegt der Anteil bei 41 Prozent.",
      );
      await viewport(page);
      const sent: string[] = [];
      page.on("request", (r) => {
        if (r.url().endsWith("/api/send")) sent.push(r.url());
      });
      const pending = page.waitForResponse((r) =>
        r.url().endsWith("/api/plan"),
      );
      await detail.getByRole("button", { name: "Versand prüfen" }).click();
      const preview = await pending;
      expect(preview.ok()).toBe(true);
      const approval = await preview.json();
      expect(approval.search).toMatchObject({
        maxCalls: 0,
        maxPages: 1,
        queries: [],
        services: {},
        options: {
          web: false,
          urls: ["https://stadt.example/bericht"],
          recheck: { source: 1, passage: 0 },
        },
      });
      const transfer = page.locator(".transfer");
      await expect(transfer).toContainText("https://stadt.example/bericht");
      expect(sent).toEqual([]);
      await transfer
        .getByRole("button", { name: "Senden", exact: true })
        .click();
      await expect(page.locator(".reply")).toHaveCount(2);
      await expect(input(page)).toHaveValue("Überlegte Folgefrage");
      await expect(
        page.locator(".reply").last().locator(".researchRef"),
      ).toHaveCount(1);
      await page
        .locator(".reply")
        .last()
        .getByRole("button", { name: "Quellen (1)", exact: true })
        .click();
      await expect(sheet).toContainText(
        "Originalseite zur ausgewählten Aussage erneut abgerufen",
      );
      await expect(sheet).toContainText("1 von 1 mit Verweis");
      await expect(sheet.locator(".researchCitation")).toHaveCount(1);
      await expect(sheet.locator(".researchCitation")).toContainText(
        "Volltextauszug",
      );
      await expect(sheet.locator(".researchCitation")).toContainText(
        "Gartenamt",
      );
      await viewport(page);
      await page.screenshot({
        animations: "disabled",
        path: info.outputPath("original.png"),
      });
      expect(sent).toHaveLength(1);
      expect(bad).toEqual([]);
    },
  );

  test(
    "T05 · used document excerpts jump to the exact Unicode range " + width,
    async ({ page }, info) => {
      const bad = await setup(page, width);
      const name = "Pflegeplan-" + width + ".md";
      await addChatFiles(page, {
        name,
        mimeType: "text/markdown",
        buffer: Buffer.from(
          "# Stadtpark\n## Gartenamt\n" +
            "🌻 Die Wiese bleibt grün. ".repeat(800) +
            "Prüfpunkt Süd 417.",
        ),
      });
      await attachedInChat(page, name);
      await input(page).fill("Was steht am Prüfpunkt Süd?");
      await input(page).press("Enter");
      const opener = button(page, "Verwendete Ausschnitte · " + name);
      const send = page
        .locator(".transfer")
        .getByRole("button", { name: "Senden", exact: true });
      await expect(opener.or(send)).toBeVisible();
      if (await send.isVisible()) await send.click();
      await expect(page.locator(".reply .prose")).toContainText(
        "Prüfpunkt Süd 417",
      );
      await opener.click();
      const sheet = dialog(page);
      const first = sheet.locator(".answerPassages section").first();
      await expect(first).toContainText("Stadtpark / Gartenamt");
      await expect(first).toContainText("Prüfpunkt Süd 417.");
      const excerpt = await first.locator("blockquote").innerText();
      await viewport(page);
      await page.screenshot({
        animations: "disabled",
        path: info.outputPath("knowledge.png"),
      });
      await first.getByRole("button", { name: "Fundstelle öffnen" }).click();
      await expect(sheet).toHaveCount(0);
      await expect(page.locator(".docHead")).toContainText("Quelle · v1");
      const mark = page.locator(".sourceText mark");
      await expect(mark).toHaveText(excerpt);
      await expect(mark).toBeInViewport();
      expect(bad).toEqual([]);
    },
  );
}

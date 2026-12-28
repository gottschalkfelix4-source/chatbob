import { test, expect, type Page } from "@playwright/test";
import { login } from "./research_ui_support";

const dialog = (p: Page) => p.getByRole("dialog");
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

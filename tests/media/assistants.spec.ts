import { test, expect, type Page } from "@playwright/test";
import { login, shot } from "./session";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function setup(p: Page) {
  const calls: string[] = [];
  p.on("request", (req) => {
    const url = new URL(req.url());
    if (
      url.hostname !== "127.0.0.1" ||
      (req.method() === "POST" &&
        /\/api\/(tools|tool-actions|plan|voice|send|media|files|tasks)/.test(
          url.pathname,
        ))
    )
      calls.push(url.pathname);
  });
  await p.route("**/*", (r) =>
    new URL(r.request().url()).hostname === "127.0.0.1"
      ? r.continue()
      : r.abort(),
  );
  await login(p);
  if (await button(p, "Navigation öffnen").isVisible())
    await button(p, "Navigation öffnen").click();
  await button(p, "Entdecken").click();
  await expect(button(p, "Assistent")).toBeVisible();
  return calls;
}

for (const mobile of [false, true])
  test(
    "Private test, review, publication and insertion " +
      (mobile ? "mobile" : "desktop"),
    async ({ page: p }) => {
      if (mobile) await p.setViewportSize({ width: 390, height: 844 });
      const calls = await setup(p);
      const name = mobile ? "Rechenhilfe" : "Kostenplanung";
      await button(p, "Assistent").click();
      const modal = p.getByRole("dialog");
      await modal.getByLabel("Name", { exact: true }).fill(name);
      await modal
        .getByLabel("Kurzbeschreibung")
        .fill("Rechnet Kosten aus und erklärt die einzelnen Schritte.");
      await modal
        .getByLabel(/Anweisungen/)
        .fill("Erkläre die Rechnung mit einem einfachen Beispiel.");
      await modal.getByLabel("Modellprofil").selectOption({ index: 1 });
      await modal.getByLabel(/Gesprächseinstiege/).fill("Was ergibt 2+3?");
      await modal
        .getByLabel("Referenzdatei hinzufügen")
        .selectOption({ label: "Kosten.txt · v1" });
      await button(p, "Als Entwurf speichern").click();
      await expect(modal).toContainText("Privater Entwurf");
      await expect(button(p, "Veröffentlichen")).toBeDisabled();
      await button(p, "Was ergibt 2+3?").click();
      await button(p, "Test prüfen").click();
      await expect(modal).toContainText("Interner Dienst");
      await expect(modal).toContainText("Werkstatt");
      expect(calls).toEqual(["/api/plan"]);
      await button(p, "Test senden").click();
      await expect(modal.locator(".studioReply p")).toHaveText("5");
      expect(calls).toEqual(["/api/plan", "/api/send"]);
      await modal
        .getByRole("checkbox", { name: /Definition und Antwort/ })
        .check();
      await expect(button(p, "Veröffentlichen")).toBeEnabled();
      expect(
        await modal.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2);
      if (!mobile) {
        await modal.locator(".studioBody").evaluate((el) => (el.scrollTop = 0));
        await expect(
          modal.getByRole("heading", { name: "Assistent · v1" }),
        ).toBeInViewport({ ratio: 1 });
        await expect(modal.locator(".studioReply")).toBeInViewport({
          ratio: 1,
        });
      }
      if (process.env.CHATBOB_MEDIA_SCREENSHOTS === "1")
        await shot(p, "assistant");
      await button(p, "Veröffentlichen").click();
      await expect(modal).toContainText("Veröffentlicht");
      await button(p, "Schließen").last().click();
      await expect(modal).toHaveCount(0);
      await p.locator(".studioOpen").filter({ hasText: name }).first().click();
      await expect(modal).toContainText("Kosten.txt");
      await modal.getByRole("radio", { name: "Was ergibt 2+3?" }).check();
      await button(p, "Im Chat verwenden").click();
      await expect(p.getByLabel("Nachricht", { exact: true })).toHaveValue(
        "Was ergibt 2+3?",
      );
      await expect(p.locator(".chiprow")).toContainText("@" + name);
      expect(calls).toEqual(["/api/plan", "/api/send"]);
    },
  );

test("Typed template pins a file, validates a date range and inserts a reviewed writing prompt", async ({
  page: p,
}) => {
  const calls = await setup(p);
  await button(p, "Vorlagen").click();
  await button(p, "Vorlage").click();
  const modal = p.getByRole("dialog");
  await modal.getByLabel("Name", { exact: true }).fill("Quartalsbericht");
  await modal
    .getByLabel(/Vorlagentext/)
    .fill(
      "Berichte über {{Quelle:file}} im Zeitraum {{Zeitraum:period}}. Grenze {{Limit:number}}. Schwerpunkt {{Ziel:choice|Zeit|Kosten}}.",
    );
  await modal.getByLabel("Arbeitsweise").selectOption("write");
  await modal.getByLabel("Zielgruppe").fill("Geschäftsleitung");
  await modal.getByLabel("Ton", { exact: true }).fill("Sachlich");
  await modal.getByLabel("Ausgabeformat").fill("Markdown");
  await button(p, "Speichern").click();
  await expect(modal).toHaveCount(0);
  await p.locator(".studioOpen").filter({ hasText: "Quartalsbericht" }).click();
  await expect(
    modal.getByRole("combobox", { name: "Quelle", exact: true }),
  ).toBeVisible();
  await modal
    .getByRole("combobox", { name: "Quelle", exact: true })
    .selectOption({ label: "Kosten.txt · v1" });
  await modal.getByLabel("Zeitraum · Von").fill("2026-01-01");
  await modal.getByLabel("Zeitraum · Bis").fill("2025-12-01");
  await modal.getByLabel("Limit").fill("12.5");
  await modal
    .getByRole("combobox", { name: "Ziel", exact: true })
    .selectOption("Kosten");
  await expect(button(p, "Einsetzen")).toBeDisabled();
  await modal.getByLabel("Zeitraum · Bis").fill("2026-03-31");
  await expect(button(p, "Einsetzen")).toBeEnabled();
  await expect(modal.locator(".studioPrompt")).toContainText(
    "Geschäftsleitung",
  );
  if (process.env.CHATBOB_MEDIA_SCREENSHOTS === "1") await shot(p, "template");
  await button(p, "Einsetzen").click();
  const box = p.getByLabel("Nachricht", { exact: true });
  await expect(box).toHaveValue(
    /Kosten\.txt im Zeitraum 2026-01-01 – 2026-03-31/,
  );
  await expect(box).toHaveValue(/Grenze 12\.5\. Schwerpunkt Kosten\./);
  await expect(p.locator(".chiprow")).toContainText("Kosten.txt");
  expect(calls).toEqual([]);
});

test("Test reset and version restoration remain private", async ({
  page: p,
}) => {
  const calls = await setup(p);
  await button(p, "Assistent").click();
  const modal = p.getByRole("dialog");
  await modal.getByLabel("Name", { exact: true }).fill("Testgeschichte");
  await modal.getByLabel(/Anweisungen/).fill("Erkläre die Rechnung.");
  await button(p, "Als Entwurf speichern").click();
  await modal.getByLabel("Testfrage").fill("2 + 3");
  await button(p, "Test prüfen").click();
  await button(p, "Test senden").click();
  await expect(modal.locator(".studioReply p")).toHaveText("5");
  await button(p, "Test zurücksetzen").click();
  await expect(modal.locator(".studioReply")).toHaveCount(0);
  await expect(button(p, "Veröffentlichen")).toBeDisabled();
  await modal.getByLabel(/Anweisungen/).fill("Neue Anweisungen.");
  await button(p, "Als Entwurf speichern").click();
  await expect(modal).toContainText("Assistent · v2");
  await button(p, "Versionen").click();
  await button(p, "Wiederherstellen").click();
  await expect(modal).toHaveCount(0);
  const entry = p.locator(".studioOpen").filter({ hasText: "Testgeschichte" });
  await expect(entry).toContainText("v3");
  await expect(entry).toContainText("Privater Entwurf");
  expect(calls.slice(0, 2)).toEqual(["/api/plan", "/api/send"]);
});

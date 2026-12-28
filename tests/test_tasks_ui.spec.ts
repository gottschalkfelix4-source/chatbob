import { test, expect, type Page } from "@playwright/test";
import { login } from "./ui/support";

const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
const modal = (p: Page) => p.getByRole("dialog");
async function layout(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await modal(p).evaluateAll((els) =>
      els.every((el) => el.clientWidth >= el.scrollWidth - 1),
    ),
  ).toBe(true);
}

for (const width of [1440, 360]) {
  test(
    "T19 schedule preview, history and account switch " + width,
    async ({ page: p }) => {
      const errors: string[] = [],
        outgoing: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("request", (r) => {
        if (/\/api\/(send|plan|task-channels\/challenge)\b/.test(r.url()))
          outgoing.push(r.url());
      });
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      const input = p.getByLabel("Nachricht", { exact: true });
      const name = "Bericht " + width;
      await input.fill("Erinnere mich werktags um 8 Uhr an den " + name);
      await input.press("Enter");
      await expect(modal(p)).toContainText("Erinnerung planen");
      await expect(
        modal(p).getByRole("button", { name: "Vorschau" }),
      ).toBeDisabled();
      await modal(p).getByLabel("Welche Tage zählen").selectOption("5");
      await click(p, "Vorschau");
      await expect(modal(p).locator(".taskPreview")).toContainText(
        "Ohne Modellaufruf",
      );
      await expect(modal(p).locator(".taskPreview li")).toHaveCount(5);
      await expect(modal(p).locator(".taskPreview")).toContainText("Ada");
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/task-preview-" + width + ".png",
      });
      await click(p, "Zeitplan speichern");
      const saved = p.getByRole("region", { name: "Gespeicherte Aufgabe" });
      await expect(saved).toContainText(name);
      await saved.getByRole("button", { name: "Pausieren" }).click();
      await expect(saved).toContainText("Pausiert");
      const row = p.locator(".taskPage .entry").filter({ hasText: name });
      await row.getByRole("button", { name: "Fortsetzen" }).click();
      await expect(saved).toContainText("Aktiv");
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/tasks-" + width + ".png",
      });
      await row.getByRole("button", { name: "Mehr" }).click();
      await p.getByRole("menuitem", { name: "Jetzt ausführen" }).click();
      await expect
        .poll(async () => {
          const r = await p.request.get("/api/notifications");
          return (await r.json()).some((n: { text: string }) =>
            n.text.includes(name),
          );
        })
        .toBe(true);
      await click(p, "Zustellwege");
      await expect(modal(p)).toContainText("Browser-Push");
      await expect(modal(p)).toContainText("Nicht eingerichtet");
      await click(p, "Zustellung verwalten");
      await expect(modal(p)).toContainText("Web Push aktivieren");
      await layout(p);
      await click(p, "Schließen");
      if (width === 360) await click(p, "Navigation öffnen");
      await p.getByRole("button", { name: /Benachrichtigungen/ }).click();
      await modal(p)
        .getByRole("button", { name: new RegExp(name) })
        .click();
      await expect(modal(p)).toContainText("Manuell gestartet");
      await modal(p)
        .getByText(/Änderungen ·/)
        .click();
      await expect(modal(p)).toContainText("Fortgesetzt");
      await layout(p);
      await click(p, "Schließen");
      if (width === 360) await click(p, "Navigation öffnen");
      await p.locator(".sidebar .profile").click();
      await p.getByRole("menuitem", { name: "Abmelden" }).click();
      await p.locator("input[name=email]").fill("cleo@example.test");
      await p.locator("input[name=password]").fill("Test only! local 390");
      await click(p, "Anmelden");
      await expect(input).toBeVisible();
      if (width === 360) await click(p, "Navigation öffnen");
      await p.getByRole("button", { name: /Benachrichtigungen/ }).click();
      await expect(modal(p)).toContainText("Keine Benachrichtigungen");
      await expect(p.locator("body")).not.toContainText(name);
      await click(p, "Schließen");
      await input.fill("Erinnere mich Montag um 8 Uhr an den Bericht");
      await input.press("Enter");
      await expect(modal(p).getByLabel("Wiederholung")).toHaveValue("once");
      await click(p, "Vorschau");
      await expect(modal(p).locator(".taskPreview")).toContainText("Cleo");
      expect(errors).toEqual([]);
      expect(outgoing).toEqual([]);
    },
  );
}

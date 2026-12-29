import { test, expect, type Page } from "@playwright/test";
import { login } from "./research_ui_support";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function verifyLayout(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await p
      .locator('[role="dialog"]')
      .evaluateAll((els) =>
        els.every((el) => el.clientWidth >= el.scrollWidth - 1),
      ),
  ).toBe(true);
}

for (const width of [1440, 360]) {
  test(
    "Only reviewed public terms reach the diagnostic " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      await button(p, "Recherchieren").click();
      const calls: string[] = [];
      p.on("request", (r) => {
        if (r.url().endsWith("/api/research/test"))
          calls.push(r.postDataJSON().query);
      });
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill(
        "Anteil C:\\Archiv\\Privater Ordner\\Muster Stand.xlsx demo%2540privat.test",
      );
      await input.press("Enter");
      const dialog = p.getByRole("dialog");
      const first = p.getByLabel("Suchfrage 1");
      await expect(first).toHaveValue("Anteil");
      await expect(dialog).toContainText("Mögliche private Angaben");
      await expect(p.getByLabel("Suchfrage 3")).toHaveValue(
        "Anteil Kritik Gegenbelege",
      );
      await verifyLayout(p);
      await first.fill(
        "Erste Messung 192.168.10.11 Authorization: Bearer NurTestMuster",
      );
      const prompts: string[] = [];
      p.on("dialog", async (message) => {
        prompts.push(message.message());
        if (prompts.length === 1) await message.dismiss();
        else await message.accept();
      });
      const action = button(p, "Erste Frage testen");
      await action.click();
      await expect.poll(() => prompts.length).toBe(1);
      await expect(action).toBeEnabled();
      expect(prompts[0].endsWith("\n\nErste Messung")).toBe(true);
      expect(calls).toEqual([]);
      await action.click();
      await expect(
        dialog.getByRole("status").filter({ hasText: "1 Treffer" }),
      ).toContainText("Erste Messung");
      expect(calls).toEqual(["Erste Messung"]);
      await verifyLayout(p);
    },
  );
  test(
    "Editable search, linked sources and report " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      await button(p, "Recherchieren").click();
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill("Wie hoch ist der Anteil?");
      await input.press("Enter");
      const dialog = p.getByRole("dialog");
      await expect(dialog).toContainText("Rechercheplan");
      await p.getByLabel("Originalseiten aufrufen").uncheck();
      await p.getByLabel("Suchfrage 1").fill("Erste Messung");
      await p.getByLabel("Suchfrage 2").fill("Zweite Studie");
      await p.getByLabel("Suchfrage 3").fill("Dritt Archiv");
      p.once("dialog", (d) => d.accept());
      await button(p, "Erste Frage testen").click();
      await expect(dialog).toContainText("1 Treffer");
      await verifyLayout(p);
      await p.screenshot({ path: ".local/research-ui/plan-" + width + ".png" });
      await button(p, "Versand prüfen").click();
      await expect(p.locator(".transfer")).toContainText("Erste Messung");
      await p
        .locator(".transfer")
        .getByRole("button", { name: "Senden", exact: true })
        .click();
      await expect(p.locator(".reply .prose")).toContainText(
        "Die Ergebnisse weichen ab",
      );
      await expect(p.locator(".researchRef")).toHaveCount(2);
      await p.locator(".researchRef").nth(1).click();
      await expect(dialog.locator(".researchCitation.selected")).toContainText(
        "58 Prozent",
      );
      await expect(dialog.locator(".researchCitation")).toHaveCount(3);
      await expect(dialog).toContainText("Mögliche Widersprüche");
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/sources-" + width + ".png",
      });
      for (const ext of ["PDF", "DOCX"]) {
        const download = p.waitForEvent("download");
        await button(p, ext).click();
        expect((await download).suggestedFilename()).toBe(
          "Chatbob-Recherche." + ext.toLowerCase(),
        );
      }
      expect(errors).toEqual([]);
    },
  );
  test(
    "Tool preview, reject, read rule and connector " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      if (width === 360)
        await p.getByRole("button", { name: /^Navigation( öffnen)?$/ }).click();
      await button(p, "Entdecken").click();
      await button(p, "Werkzeuge").click();
      const dialog = p.getByRole("dialog");
      await expect(p.locator(".toolList")).toContainText("Archivsuche");
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/tools-" + width + ".png",
      });
      p.once("dialog", (d) => d.accept());
      await button(p, "Verbindung prüfen").click();
      await expect(
        p.getByText("Ziel erreichbar.", { exact: false }),
      ).toBeVisible();
      await button(p, "Aufrufen").click();
      await dialog
        .locator("textarea")
        .fill(JSON.stringify({ query: "Planung " + width }));
      await button(p, "Vorschau erstellen").click();
      await expect(dialog).toContainText("Diesen Aufruf prüfen");
      await button(p, "Ablehnen").click();
      await button(p, "Vorschau erstellen").click();
      await p.getByLabel(/Diesen identischen Lesezugriff/).check();
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/approval-" + width + ".png",
      });
      await button(p, "Zulassen und ausführen").click();
      await expect(dialog).toContainText("Treffer aus dem Testarchiv");
      await p.keyboard.press("Escape");
      await button(p, "Verlauf").click();
      await expect(p.locator(".dataList.toolList")).toContainText(
        "Erfolgreich",
      );
      await p.locator(".toolList details summary").first().click();
      await button(p, "Leseregel widerrufen").first().click();
      await button(p, "Konnektoren").click();
      await button(p, "Verbinden").click();
      await dialog
        .locator("input[type=password]")
        .fill("SyntheticPersonalFixture");
      await dialog
        .getByRole("button", { name: "Verbinden", exact: true })
        .click();
      await button(p, "Aufrufen").click();
      await dialog.locator("textarea").fill(JSON.stringify({ query: "Daten" }));
      await button(p, "Vorschau erstellen").click();
      await button(p, "Nur diesmal ausführen").click();
      await expect(dialog).toContainText("Treffer aus dem Testarchiv");
      await p.keyboard.press("Escape");
      await button(p, "Verbunden").click();
      p.once("dialog", (d) => d.accept());
      await button(p, "Trennen").click();
      await expect(button(p, "Verbinden")).toBeVisible();
      expect(errors).toEqual([]);
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "T22 · pausieren, Runde abwählen und mit Belegen weiterarbeiten " + width,
    async ({ page: p }) => {
      const errors: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      await button(p, "Recherchieren").click();
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill("Wie hoch ist der Anteil?");
      await input.press("Enter");
      const dialog = p.getByRole("dialog");
      await p.getByLabel("Originalseiten aufrufen").uncheck();
      await p.getByLabel("Zwischen Suchläufen pausieren").check();
      for (const [i, q] of [
        "Erste Messung",
        "Zweite Studie",
        "Dritt Archiv",
      ].entries()) {
        await p.getByLabel("Suchfrage " + (i + 1)).fill(q);
      }
      await button(p, "Versand prüfen").click();
      const transfer = p.locator(".transfer");
      await transfer
        .getByRole("button", { name: "Senden", exact: true })
        .click();
      const wait = p.locator(".researchDecision");
      await expect(wait).toContainText("Recherche pausiert");
      await wait.getByLabel(/Dritt Archiv/).uncheck();
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/paused-" + width + ".png",
      });
      if (width === 360) {
        await button(p, "Stoppen").click();
        await expect(wait).toHaveCount(0);
        await p.reload();
        await expect(input).toBeVisible();
      } else {
        await button(p, "Recherche fortsetzen").click();
        await expect(p.locator(".reply .prose")).toContainText(
          "Die Ergebnisse weichen ab",
        );
        await button(p, "Quellen (3)").click();
        await dialog.getByText("Suchläufe und Auswahl").click();
        await expect(dialog).toContainText("Abgewählt");
        await p.keyboard.press("Escape");
      }
      await expect(button(p, "Mit Belegen weiterarbeiten")).toBeVisible();
      await input.fill("Diesen Entwurf behalten");
      await expect(input).toHaveValue("Diesen Entwurf behalten");
      await button(p, "Mit Belegen weiterarbeiten").click();
      await expect(dialog).toContainText("Gespeicherte Belege");
      await expect(dialog).toContainText("Keine neuen Webabrufe");
      await expect(dialog.getByLabel("Websuche")).not.toBeChecked();
      if (width === 1440) {
        await dialog.getByLabel(/Gespeicherter Auszug/).uncheck();
      }
      await dialog
        .getByLabel("Weiterführende Frage")
        .fill("Welche Unsicherheiten bleiben?");
      await verifyLayout(p);
      await p.screenshot({
        path: ".local/research-ui/retained-" + width + ".png",
      });
      const preview = p.waitForResponse((r) => r.url().endsWith("/api/plan"));
      await button(p, "Versand prüfen").click();
      const plan = await (await preview).json();
      expect(plan.search.maxCalls).toBe(0);
      expect(plan.search.maxPages).toBe(0);
      expect(plan.search.retained).toHaveLength(width === 1440 ? 2 : 1);
      await expect(transfer).toContainText("ohne erneuten Abruf");
      await transfer
        .getByRole("button", { name: "Senden", exact: true })
        .click();
      await expect(p.locator(".reply .prose").last()).toContainText(
        "Die Ergebnisse weichen ab",
      );
      await expect(input).toHaveValue("Diesen Entwurf behalten");
      await button(p, width === 1440 ? "Quellen (2)" : "Quellen (1)")
        .last()
        .click();
      await expect(dialog).toContainText("Übernommener Beleg");
      await verifyLayout(p);
      expect(errors).toEqual([]);
    },
  );
}

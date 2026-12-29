import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { address as root } from "./base";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });

async function nav(page: Page) {
  if (await button(page, "Navigation öffnen").isVisible())
    await button(page, "Navigation öffnen").click();
}

for (const width of [1440, 390]) {
  test(
    "Template JSON, reviewed import and anonymous report " + width,
    async ({ page }) => {
      const issues: string[] = [];
      const requests: string[] = [];
      await page.setViewportSize({ width, height: width === 390 ? 844 : 920 });
      await page.route("**/*", (route) => {
        const req = route.request(),
          url = req.url();
        if (
          !url.startsWith(root) ||
          /\/api\/(plan|send|media|tasks\/run|tools|voice)\b/.test(url)
        ) {
          issues.push("unexpected request");
          return route.abort();
        }
        if (url.includes("/api/imports/"))
          requests.push(url.split("/api/imports/")[1]);
        return route.continue();
      });
      page.on("pageerror", (e) => issues.push(e.name));
      await page.goto("./");
      await page.locator("input[name=email]").fill("admin@example.test");
      await page.locator("input[name=password]").fill("Test only! local 390");
      await button(page, "Anmelden").click();
      await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();

      const title = "Datenübernahme " + width;
      const headers = { "X-Chatbob": "1" };
      const content = Buffer.from("Reine Testdaten " + width);
      const upload = await page.request.post(root + "api/files", {
        headers,
        multipart: {
          file: {
            name: "Unterlagen.txt",
            buffer: content,
            mimeType: "text/plain",
          },
          local: "true",
        },
      });
      expect(upload.ok()).toBe(true);
      const attachment = await upload.json();
      const template = await page.request.post(root + "api/items", {
        headers,
        data: {
          kind: "template",
          name: title,
          meta: {
            text: "Fasse {{Thema}} zusammen",
            description: "Kurzbericht",
            fields: {
              mode: "write",
              tone: "Sachlich",
              audience: "Arbeitsgruppe",
            },
            format: "Markdown",
            files: [{ id: attachment.id, rev: 1 }],
          },
        },
      });
      expect(template.ok()).toBe(true);
      const source = await template.json();
      await nav(page);
      await button(page, "Entdecken").click();
      await button(page, "Vorlagen").click();
      await button(page, "Mehr zu " + title).click();
      const firstDownload = page.waitForEvent("download");
      await page
        .getByRole("menuitem", { name: "Vorlage als JSON exportieren" })
        .click();
      const first = await firstDownload;
      expect(first.suggestedFilename()).toBe("Chatbob-Template.json");
      const text = await readFile(await first.path(), "utf8");
      expect(text).not.toContain(attachment.id);
      expect(text).not.toContain(source.id);
      expect(text).not.toContain("Reine Testdaten");
      const data = JSON.parse(text);
      expect(data.format).toBe("chatbob-template/1");
      expect(data.local).toBe(true);
      await nav(page);
      await page
        .getByRole("button", { name: /Profil und Einstellungen/ })
        .click();
      await page
        .getByRole("menuitem", { name: "Einstellungen", exact: true })
        .click();
      await button(page, "Datenschutz").click();
      await button(page, "Chats und Vorlagen importieren").click();
      const dialog = page.locator(".importDialog");
      const secret = {
        ...data,
        name: "Gesperrt",
        text: "Passwort: Beispielangabe_42",
      };
      const missing = {
        ...data,
        name: "Fehlende Datei",
        fields: { mode: "copy" },
        files: [],
      };
      await dialog.locator("input[type=file]").setInputFiles({
        name: "Export.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify([data, secret, missing])),
      });
      await button(page, "Vorschau öffnen").click();
      const review = dialog.locator(".importText");
      await expect(review).toContainText("Sachlich");
      await expect(review).toContainText("Arbeitsgruppe");
      await expect(review).toContainText("Markdown");
      await expect(dialog).toContainText("Gleicher Name");
      await expect(dialog).toContainText(
        "Wegen möglicher Zugangsdaten ausgeschlossen",
      );
      await expect(dialog).not.toContainText("Beispielangabe");
      await expect(
        dialog.getByRole("checkbox", { name: "Fehlende Datei" }),
      ).toBeDisabled();
      await button(page, "Alle auswählen").click();
      const select = review.locator(".importFileLinks select");
      await expect(select).toHaveValue("");
      await select.selectOption({ index: 1 });
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2);
      await button(page, "1 privat übernehmen").click();
      await expect(dialog).toContainText(title + " (2)");
      await expect(dialog).toContainText("1/1 Anhänge zugeordnet");
      const reportDownload = page.waitForEvent("download");
      await button(page, "Bericht speichern").click();
      const report = await readFile(
        await (await reportDownload).path(),
        "utf8",
      );
      expect(report).not.toContain(title);
      expect(report).not.toContain("Unterlagen.txt");
      expect(report).not.toContain("Beispielangabe");
      const parsed = JSON.parse(report);
      expect(parsed.created).toBe(1);
      expect(parsed.protected).toBe(1);
      expect(parsed.entries[0].id).toBeUndefined();
      expect(parsed.entries[0].linked).toBe(1);
      expect(parsed.entries[0].status).toBe("renamed");
      await button(page, "Fertig").click();
      const entries = await (
        await page.request.get(root + "api/items?kind=template", { headers })
      ).json();
      const copy = entries.items.find(
        (x: { name: string }) => x.name === title + " (2)",
      );
      expect(copy.meta.files[0].id).toBe(attachment.id);
      expect(copy.local).toBe(true);
      expect(copy.meta.fields.tone).toBe("Sachlich");
      expect(requests).toEqual(["preview", "apply"]);
      expect(issues).toEqual([]);
    },
  );
}

import { test, expect, type Page } from "@playwright/test";

import { address as root } from "./base";
import { attachedInChat } from "../chatAttachment";
const buttons = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const headers = { "X-Chatbob": "1" };

for (const width of [1440, 390]) {
  test(
    "T09 safe context correction, unknown price, local warning and reset time " +
      width,
    async ({ page }) => {
      const issues: string[] = [];
      const requests: string[] = [];
      await page.setViewportSize({ width, height: width === 390 ? 844 : 920 });
      await page.route("**/*", (route) => {
        const req = route.request(),
          url = req.url();
        if (!url.startsWith(root)) {
          issues.push("non-local URL");
          return route.abort();
        }
        if (req.method() === "POST" && url.endsWith("/api/send"))
          requests.push("send");
        return route.continue();
      });
      page.on("pageerror", (err) => issues.push(err.name));
      await page.goto("./");
      await page.locator("input[name=email]").fill("admin@example.test");
      await page.locator("input[name=password]").fill("Test only! local 390");
      await buttons(page, "Anmelden").click();
      const composer = page.getByLabel("Nachricht", { exact: true });
      await expect(composer).toBeVisible();
      const conn = (
        await (
          await page.request.get(root + "api/connections", { headers })
        ).json()
      ).items[0];
      const meter = "Testbudget " + width;
      const unknown = "Ohne Preis " + width;
      const usd = "Dollarpreis " + width;
      const free = "Kostenfrei " + width;
      for (const name of [meter, unknown, usd, free]) {
        const response = await page.request.put(root + "api/models/new", {
          headers,
          data: {
            name,
            connection: conn.id,
            exact:
              "quota-check/" + width + "-" + name.split(" ")[0].toLowerCase(),
            context: 2048,
            output: 100,
            ...(name === unknown
              ? { limits: { cost: 1 } }
              : name === usd
                ? { priceIn: 10, priceOut: 25, currency: "USD" }
                : name === free
                  ? { priceIn: 0, priceOut: 0, currency: "CHF" }
                  : {
                      priceIn: 5,
                      priceOut: 25,
                      limits: { messages: 1, periodHours: 24, warn: 80 },
                    }),
          },
        });
        expect(response.status()).toBe(200);
      }
      await page.reload();
      async function model(name: string) {
        await page.locator(".modelChoose").click();
        await page.locator(".pickerLine").filter({ hasText: name }).click();
        await expect(page.locator(".modelChoose")).toContainText(name);
      }
      async function plan(text: string) {
        const response = page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/plan") && r.request().method() === "POST",
        );
        await composer.fill(text);
        await composer.press("Enter");
        return await response;
      }
      const issue = page.locator(".budgetIssue");
      await model(unknown);
      const denied = await plan("Ein einfacher Test");
      expect(denied.status()).toBe(429);
      expect(denied.headers()["x-chatbob-limit"]).toBe("unknownCost");
      expect(denied.headers()["x-chatbob-limit-until"]).toBeUndefined();
      await expect(issue).toContainText("Preis unbekannt");
      await expect(issue).not.toContainText("Neues Zeitfenster");
      await expect(composer).toHaveValue("Ein einfacher Test");
      await buttons(page, "Modellauswahl prüfen").click();
      await expect(page.locator(".dialog")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await model(meter);
      const input = page.locator("input[type=file][multiple]").first();
      await input.setInputFiles({
        name: "Notiz.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Reine Testdaten"),
      });
      await attachedInChat(page, "Notiz.txt");
      await expect(composer).toBeEditable();
      const large = "Preis ".repeat(600);
      const saved = page.waitForResponse(
        (r) =>
          r.url().includes("/api/drafts/") &&
          r.request().method() === "PUT" &&
          !!r.request().postData()?.includes("Preis Preis"),
      );
      expect((await plan(large)).status()).toBe(413);
      await expect(issue).toContainText("Kontext zu klein");
      await expect(composer).toHaveValue(large);
      await buttons(page, "Antwortlänge anpassen").click();
      await expect(page.getByRole("dialog")).toContainText("Modellparameter");
      await page.keyboard.press("Escape");
      await saved;
      await page.reload();
      await expect(composer).toHaveValue(large);
      await expect(page.locator(".filetag")).toContainText("Notiz.txt");
      await composer.fill("");
      await page.getByRole("button", { name: "Entfernen Notiz.txt" }).click();
      expect(requests).toEqual([]);

      await model(meter);
      const first = await plan("Jetzt kurz");
      expect(first.status()).toBe(200);
      const warning = (await first.json()).targets[0].warnings[0];
      expect(warning.key).toBe("messages");
      await expect(page.locator(".reply")).toContainText("Lokale Testantwort");
      await expect(page.locator(".budgetWarnings")).toContainText(
        "Neues Zeitfenster ab",
      );
      await expect(page.locator(".budgetWarnings")).toContainText(meter);
      const draft = "Entwurf bleibt verfügbar";
      const pending = page.waitForResponse(
        (r) =>
          r.url().includes("/api/drafts/") &&
          r.request().method() === "PUT" &&
          !!r.request().postData()?.includes(draft),
      );
      const blocked = await plan(draft);
      expect(blocked.status()).toBe(429);
      const until = Number(blocked.headers()["x-chatbob-limit-until"]);
      expect(until).toBe(warning.until);
      expect(until % 86400000).toBe(0);
      const formatted = await page.evaluate(
        (value) =>
          new Date(value).toLocaleString("de-DE", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Europe/Berlin",
          }),
        until,
      );
      await expect(issue).toContainText("Nachrichten");
      await expect(issue).toContainText("Belegt 1");
      await expect(issue).toContainText(formatted);
      expect(
        await issue.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2);
      await expect(composer).toHaveValue(draft);
      await pending;
      await buttons(page, "Entwurf bearbeiten").click();
      await expect(composer).toBeFocused();
      expect(requests).toEqual(["send"]);
      if (width === 390) {
        const account = (
          await (await page.request.get(root + "api/boot", { headers })).json()
        ).user;
        const path = root + "api/admin/accounts/" + account.id;
        const limit = async (limits: Record<string, number>) => {
          const res = await page.request.patch(path, {
            headers,
            data: { limits },
          });
          expect(res.ok()).toBe(true);
        };
        await limit({ cost: 1 });
        await model(usd);
        const mixed = await plan(draft);
        expect(mixed.status()).toBe(429);
        expect(mixed.headers()["x-chatbob-limit"]).toBe("mixedCurrency");
        await expect(issue).toContainText("Unterschiedliche Währungen");
        await expect(issue).toContainText("EUR");
        await expect(composer).toHaveValue(draft);
        expect(requests).toEqual(["send"]);
        await model(free);
        expect((await plan("Kurz und kostenlos")).status()).toBe(200);
        await expect(page.locator(".reply").last()).toContainText(
          "Lokale Testantwort",
        );
        await expect(composer).toHaveValue("");
        await limit({});
        await model(usd);
        expect(
          (await plan("Separat ohne gemeinsames Kostenlimit")).status(),
        ).toBe(200);
        await expect(page.locator(".reply")).toHaveCount(3);
        await expect(page.locator(".reply").last()).toContainText(
          "Lokale Testantwort",
        );
        expect(requests).toEqual(["send", "send", "send"]);
        await buttons(page, "Navigation öffnen").click();
        await buttons(page, "Verwaltung").click();
        await page
          .locator(".tabs")
          .getByRole("button", { name: "Verbrauch", exact: true })
          .click();
        await page
          .getByLabel("Verbrauch anzeigen für")
          .selectOption(account.id);
        const breakdown = page.locator(".quotaCosts");
        await expect(breakdown).toContainText("EUR");
        await expect(breakdown).toContainText("USD");
        await expect(breakdown).not.toContainText("CHF");
        expect(
          await breakdown.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThan(2);
      }
      expect(issues).toEqual([]);
    },
  );
}

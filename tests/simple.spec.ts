import { test, expect } from "@playwright/test";
import { login, shot } from "./ui/support";

test("Project-only instructions never reach a provider", async ({
  page: p,
}) => {
  await login(p);
  const sent: string[] = [];
  p.on("request", (r) => {
    if (
      /\/api\/(send|plan|memory)(?:$|\/)/.test(r.url()) &&
      r.method() !== "GET"
    )
      sent.push(r.url());
  });
  const input = p.getByLabel("Nachricht", { exact: true });
  await input.fill("Das gilt nur für dieses Projekt.");
  await input.press("Enter");
  await expect(p.getByText(/Öffne ein bearbeitbares Projekt/)).toBeVisible();
  await p
    .locator(".histItem")
    .getByRole("button", { name: "Büroumzug", exact: true })
    .click();
  await expect(input).toHaveValue("");
  await input.fill("Das gilt nur für dieses Projekt.");
  await input.press("Enter");
  const modal = p.getByRole("dialog");
  await expect(modal).toBeVisible();
  const field = modal.getByLabel("Anweisungen");
  await expect(field).toBeFocused();
  await field.fill("Alle Längen in Zentimetern.");
  await modal.getByRole("button", { name: "Speichern" }).click();
  await expect(modal).toHaveCount(0);
  await expect(input).toHaveValue("");
  await input.fill("This only applies to this project!");
  await input.press("Enter");
  await expect(field).toHaveValue("Alle Längen in Zentimetern.");
  await p.keyboard.press("Escape");
  await expect(input).toHaveValue("This only applies to this project!");
  expect(sent).toEqual([]);
});

test("Long reply reconnects and sections stay navigable", async ({
  page: p,
}) => {
  await login(p);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Network.enable");
  // Chromium keeps open loopback sockets when switching offline. Act as
  // a proxy that delivers five real deltas, then closes the first SSE.
  await p.route(
    "**/api/messages/*/events?*",
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        url.origin !== new URL(p.url()).origin ||
        url.hostname !== "127.0.0.1"
      )
        return route.abort();
      const source = await fetch(url, {
        headers: { cookie: (await request.headerValue("cookie")) || "" },
        redirect: "error",
      });
      const reader = source
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      let body = "";
      try {
        while (body.split("event: delta").length < 6) {
          const { value, done } = await reader.read();
          if (done) break;
          body += value;
        }
      } finally {
        await reader.cancel();
      }
      await route.fulfill({ contentType: "text/event-stream", body });
    },
    { times: 1 },
  );
  const connections = new Set<string>();
  const deltas: string[] = [];
  let sends = 0;
  cdp.on("Network.eventSourceMessageReceived", (ev) => {
    if (ev.eventName === "delta") deltas.push(ev.data);
    if (ev.eventName === "delta" || ev.data.includes('"role":"assistant"'))
      connections.add(ev.requestId);
  });
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sends++;
  });
  const input = p.getByLabel("Nachricht", { exact: true });
  await input.fill("Abschnitte mit Verbindungstest");
  await input.press("Enter");
  const reply = p.locator(".reply .prose");
  await expect(reply).toContainText("Kapitel 2");
  await expect.poll(() => deltas.length).toBeGreaterThan(1);
  await expect
    .poll(() => connections.size, { timeout: 10000 })
    .toBeGreaterThan(1);
  await p.locator(".messages").evaluate((el) => el.scrollTo(0, 0));
  await expect(reply).toContainText("Letzte Zeile.", { timeout: 15000 });
  await expect(reply.getByRole("heading")).toHaveCount(12);
  expect(
    ((await reply.textContent())!.match(/Kostenplanung/g) || []).length,
  ).toBe(252);
  expect(sends).toBe(1);
  expect(deltas.every((s) => !s.includes('"meta":'))).toBeTruthy();
  await expect(p.locator(".latest")).toBeVisible();
  await expect
    .poll(() => p.locator(".messages").evaluate((el) => el.scrollTop))
    .toBeLessThan(80);
  await reply.getByRole("button", { name: "Abschnitte" }).click();
  await expect(p.getByRole("menuitem")).toHaveCount(12);
  await p.getByRole("menuitem", { name: "8. Kapitel 8", exact: true }).click();
  const heading = reply.getByRole("heading", {
    name: "Kapitel 8",
    exact: true,
  });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await p.locator(".latest").click();
  await expect(p.locator(".latest")).toHaveCount(0);
});

for (const width of [1600, 360])
  test(
    "Continue a limited reply once without losing the draft " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height: width > 500 ? 910 : 800 });
      await login(p);
      const sent: any[] = [];
      p.on("request", (r) => {
        if (r.url().endsWith("/api/send")) sent.push(r.postDataJSON());
      });
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill("Abbruch am Limit prüfen");
      await input.press("Enter");
      const resume = p.getByRole("button", {
        name: "Weiterschreiben",
        exact: true,
      });
      await expect(resume).toBeVisible();
      await expect(p.locator(".reply .prose")).toContainText(
        "Hier ist Teil eins.",
      );
      await expect(p.locator(".outputNotice")).toContainText("1.024 Tokens");
      expect(sent.length).toBe(1);
      await p.reload();
      await expect(resume).toBeVisible();
      await input.fill("Mein ungesendeter Entwurf");
      await resume.click();
      await expect(p.locator(".reply .prose").last()).toContainText(
        "Hier ist Teil zwei.",
      );
      await expect(input).toHaveValue("Mein ungesendeter Entwurf");
      await expect(resume).toHaveCount(0);
      expect(sent).toHaveLength(2);
      expect(sent[1].parent).toBeTruthy();
      expect(sent[1].web).toBe("off");
      expect(sent[1].edit).toBe(false);
      expect(sent[1].text).not.toContain("Entwurf");
      expect(sent[1].files).toEqual([]);
      await expect
        .poll(() => p.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    },
  );
for (const width of [1600, 360])
  test(
    "Direct text, smooth display and stop at " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height: width > 500 ? 910 : 800 });
      p.on("console", (m) => {
        if (m.type() === "error") console.log(m.text().slice(0, 320));
      });
      await login(p);
      const input = p.getByLabel("Nachricht", { exact: true });
      await expect(p.locator("html")).toHaveAttribute("data-theme", "dark");
      await p.mouse.move(width - 2, 100);
      await shot(p, "start-dark");
      const menu = p.getByRole("button", { name: "Anhänge und Werkzeuge" });
      await menu.click();
      await expect(p.locator(".plusPopup")).toBeVisible();
      await shot(p, "plus-dark");
      await p.keyboard.press("Escape");
      await input.fill("2+3");
      await expect(p.locator(".targetLine")).toContainText("Extern");
      await input.press("Enter");
      await expect(p.locator(".reply .prose")).toContainText("5");
      await expect(p.locator(".transfer")).toHaveCount(0);
      await input.fill("Bitte eine lange Antwort zum Kostenvergleich.");
      const lengths: number[] = [];
      await p.evaluate(() => {
        (window as any).sizes = [];
        new MutationObserver(() => {
          const n =
            document.querySelectorAll(".reply .prose")[1]?.textContent?.length;
          if (n) (window as any).sizes.push(n);
        }).observe(document.body, {
          subtree: true,
          characterData: true,
          childList: true,
        });
      });
      await input.press("Enter");
      await expect(p.locator(".reply .prose").last()).toContainText(
        "Abschnitt 4.",
      );
      await shot(p, "response-dark");
      lengths.push(...(await p.evaluate(() => (window as any).sizes)));
      expect(new Set(lengths).size).toBeGreaterThan(7);
      await p.getByRole("button", { name: "Stoppen", exact: true }).click();
      await expect(p.locator(".reply").last()).toContainText("Gestoppt");
      await expect(p.getByRole("dialog")).toHaveCount(0);
      await expect(p.locator(".transfer")).toHaveCount(0);
      await expect
        .poll(() => p.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    },
  );

for (const width of [1600, 360])
  test(
    "Reasoning effort to gateway and reset at " + width,
    async ({ page: p }) => {
      await p.setViewportSize({ width, height: width > 500 ? 910 : 800 });
      await login(p);
      const picker = p.locator(".modelChoose");
      const range = p.getByRole("slider", { name: "Denkaufwand" });
      await picker.click();
      await expect(range).toHaveAttribute("aria-valuetext", "Hoch");
      await expect(range).toBeFocused();
      await shot(p, "effort-dark");
      await range.press("Home");
      await expect(range).toHaveAttribute("aria-valuetext", "Aus");
      const box = (await range.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await p.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
      await expect(range).toHaveAttribute("aria-valuetext", "Maximal");
      await p.keyboard.press("Escape");
      await expect(picker).toContainText("Maximal");
      const input = p.getByLabel("Nachricht", { exact: true });
      await input.fill("Aufwand prüfen");
      await input.press("Enter");
      await expect(p.locator(".reply .prose").last()).toContainText(
        "Stufe max",
      );
      await picker.click();
      await p.getByRole("button", { name: "Aufwand zurücksetzen" }).click();
      await expect(range).toHaveAttribute("aria-valuetext", "Hoch");
      await p.keyboard.press("Escape");
      await input.fill("Aufwand prüfen");
      await input.press("Enter");
      await expect(p.locator(".reply .prose").last()).toContainText(
        "Stufe high",
      );
      await picker.click();
      await range.press("End");
      await p.getByRole("button", { name: /Modell auswählen/ }).click();
      await p.getByRole("button", { name: /Kompakt/ }).click();
      await expect(picker).toContainText("Kompakt");
      await picker.click();
      await expect(range).toHaveCount(0);
      await expect(
        p.getByText("Modell auswählen", { exact: true }),
      ).toBeVisible();
      await p.keyboard.press("Escape");
      await expect
        .poll(() => p.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    },
  );

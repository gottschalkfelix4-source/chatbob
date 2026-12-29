import { test, expect } from "@playwright/test";
import { login } from "../ui/support";
import { audit, button, composer, isolate } from "../accessibility/support";

test("Verweise per Tastatur, mit Vorschau und genau einer Dateiversion", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  await expect(composer(p)).toBeEditable();
  const outgoing: string[] = [];
  p.on("request", (r) => {
    if (/\/api\/(plan|send)$/.test(r.url())) outgoing.push(r.url());
  });
  await composer(p).fill("Bitte @Prüf");
  const list = p.getByRole("listbox", { name: "Verweise" });
  await expect(list.getByRole("option")).toContainText("Prüfplan.txt");
  await expect(list.getByRole("option")).toContainText(
    "Datei · v1 · Eigene Inhalte",
  );
  await composer(p).press("ArrowDown");
  await expect(list.getByRole("option")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await audit(p, "Dateiverweis per Tastatur");
  await composer(p).press("Enter");
  await expect(composer(p)).toHaveValue("Bitte ");
  await expect(p.locator(".composer .filetag")).toHaveCount(1);
  expect(outgoing).toHaveLength(0);
  await composer(p).fill("Bitte den Plan verwenden");
  const next = p.waitForRequest("**/api/send");
  await composer(p).press("Enter");
  const body = (await next).postDataJSON();
  expect(body.text).toBe("Bitte den Plan verwenden");
  expect(body.files).toHaveLength(1);
  expect(body.files[0]).toMatchObject({
    id: expect.stringMatching(/^[0-9a-f]{32}$/),
    rev: 1,
  });
  await expect(p.locator(".reply")).toContainText("Werkstatt ergibt 1.");
});

test("Verweise im Telefonformat und sichere Absage nach geänderter Version", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 720 });
  await isolate(p);
  await login(p);
  await expect(composer(p)).toBeEditable();
  await composer(p).fill("mail@example.test");
  await expect(p.locator(".refMenu")).toHaveCount(0);
  await composer(p).fill("@Prüf");
  await expect(p.getByRole("option", { name: /Prüfplan/ })).toBeInViewport();
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await p.route(/\/api\/items\/[0-9a-f]{32}$/, async (r) => {
    const response = await r.fetch();
    await r.fulfill({ response, json: { ...(await response.json()), rev: 2 } });
  });
  await p.getByRole("option", { name: /Prüfplan/ }).click();
  await expect(
    p.getByText(/Der Verweis hat sich geändert/).first(),
  ).toBeVisible();
  await expect(composer(p)).toHaveValue("@Prüf");
  await expect(p.locator(".composer .filetag")).toHaveCount(0);
  await composer(p).fill("/Sch");
  await p.getByRole("option", { name: /Schnell/ }).click();
  await expect(composer(p)).toHaveValue("");
  await expect(p.locator(".composer .chip")).toContainText("Schnell");
});

test("Werkzeugverweis öffnet nur eine Prüfung, isoliertes Projekt sperrt ihn", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  await expect(composer(p)).toBeEditable();
  const effects: string[] = [];
  p.on("request", (r) => {
    if (/\/(plan|preview|send|execute|approve|test)$/.test(r.url()))
      effects.push(r.url());
  });
  await composer(p).fill("@Archiv");
  await p.getByRole("option", { name: /Archivsuche/ }).click();
  await expect(p.getByRole("dialog")).toContainText("Archivsuche");
  expect(effects).toHaveLength(0);
  await p.keyboard.press("Escape");
  await composer(p).fill("@Exped");
  await p.getByRole("option", { name: /Neuer Projektchat/ }).click();
  await expect(p.getByRole("heading", { name: "Expedition" })).toBeVisible();
  await expect(composer(p)).toHaveValue("");
  await composer(p).fill("@Archiv");
  await expect(p.getByText("Keine passenden Verweise")).toBeVisible();
  await expect(p.getByRole("option", { name: /Archivsuche/ })).toHaveCount(0);
  await composer(p).press("Escape");
  await expect(composer(p)).toHaveValue("@Archiv");
  expect(effects).toHaveLength(0);
});

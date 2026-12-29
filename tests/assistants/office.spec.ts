import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function start(p: Page, width: number) {
  await p.setViewportSize({ width, height: width === 360 ? 780 : 960 });
  const errors: string[] = [],
    calls: string[] = [];
  p.on("pageerror", (error) => errors.push(String(error)));
  await p.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://127.0.0.1:18435") {
      errors.push("External request");
      return route.abort();
    }
    if (
      route.request().method() === "POST" &&
      /\/api\/(plan|send|media|tasks|tool-actions|voice)\b/.test(url.pathname)
    )
      calls.push(url.pathname);
    return route.continue();
  });
  await login(p);
  if (await button(p, "Navigation öffnen").isVisible())
    await button(p, "Navigation öffnen").click();
  await button(p, "Entdecken").click();
  await button(p, "Vorlagen").click();
  await button(p, "Aus Datei").click();
  return { calls, errors };
}
async function shot(p: Page, label: string) {
  const modal = p.getByRole("dialog");
  expect(
    await modal.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThan(3);
  await p.screenshot({
    path: ".local/assistant-tests/" + label + ".png",
    animations: "disabled",
  });
}
for (const width of [1440, 360]) {
  test("Lokale Ausfüllvorlage · " + width, async ({ page: p }) => {
    const { calls, errors } = await start(p, width);
    const modal = p.getByRole("dialog"),
      ext = width === 1440 ? "pptx" : "docx";
    await modal
      .getByLabel(/Vorlagendatei/)
      .selectOption({ label: "Grundlage." + ext + " · v1" });
    await modal.getByText("Felder lokal ausfüllen", { exact: true }).click();
    await expect(modal).toContainText("Erkannte Felder · 5");
    await shot(p, "starter" + width);
    await button(p, "Vorlage vorbereiten").click();
    const name = "Ausfülltest " + width;
    await modal.getByLabel("Name", { exact: true }).fill(name);
    await button(p, "Speichern").click();
    await expect(modal).toHaveCount(0);
    await p.locator(".studioOpen").filter({ hasText: name }).click();
    await modal.getByLabel("Thema", { exact: true }).fill("Frühling 2026");
    await modal.getByLabel("Zeitraum · Von").fill("2026-03-01");
    await modal.getByLabel("Zeitraum · Bis").fill("2026-02-01");
    await modal.getByLabel("Menge", { exact: true }).fill("12,5");
    await modal.getByLabel("Stand", { exact: true }).fill("2026-04-04");
    await modal
      .getByRole("combobox", { name: "Team", exact: true })
      .selectOption("Rot");
    await expect(button(p, "Kopie prüfen")).toBeDisabled();
    await modal.getByLabel("Zeitraum · Bis").fill("2026-03-31");
    await modal.getByLabel(/Name der Kopie/).fill("März " + width);
    await button(p, "Kopie prüfen").click();
    await expect(modal.locator(".studioDiff")).toContainText("Frühling 2026");
    await expect(modal.locator(".studioDiff")).toContainText("12,5");
    if (await modal.getByRole("checkbox").count())
      await modal.getByRole("checkbox").check();
    await shot(p, "review" + width);
    const waiting = p.waitForResponse((r) => r.url().endsWith("/apply-copy"));
    await button(p, "Kopie speichern").click();
    const response = await waiting;
    expect(response.ok()).toBe(true);
    const record = (await response.json()).file;
    expect(record.name).toBe("März " + width + "." + ext);
    await expect(modal).toHaveCount(0);
    await expect(
      p.getByText("Frühling 2026", { exact: false }).first(),
    ).toBeVisible();
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
  });
  test("Datei und Zeitraum · " + width, async ({ page: p }) => {
    const { calls, errors } = await start(p, width);
    const modal = p.getByRole("dialog"),
      ext = width === 1440 ? "pptx" : "docx";
    await modal
      .getByLabel(/Vorlagendatei/)
      .selectOption({ label: "Grundlage." + ext + " · v1" });
    await button(p, "Vorlage vorbereiten").click();
    const name = "Zeitvergleich " + width;
    await modal.getByLabel("Name", { exact: true }).fill(name);
    await expect(modal.getByLabel(/Vorlagentext/)).toHaveValue(
      /\{\{Datenquelle:file\}\}/,
    );
    await button(p, "Speichern").click();
    await expect(modal).toHaveCount(0);
    await p.locator(".studioOpen").filter({ hasText: name }).click();
    await modal
      .getByRole("combobox", { name: "Datenquelle", exact: true })
      .selectOption({ label: "Kosten.txt · v1" });
    await modal.getByLabel("Zeitraum · Von").fill("2026-01-01");
    await modal.getByLabel("Zeitraum · Bis").fill("2026-03-31");
    await expect(modal.locator(".studioPrompt")).toContainText("Kosten.txt");
    await shot(p, "period" + width);
    await button(p, "Einsetzen").click();
    const input = p.getByLabel("Nachricht", { exact: true });
    await expect(input).toHaveValue(/2026-01-01 – 2026-03-31/);
    await expect(p.locator(".chiprow")).toContainText("Kosten.txt");
    await expect(p.locator(".chiprow")).toContainText("Grundlage." + ext);
    expect(calls).toEqual([]);
    const lookup = p.waitForResponse((r) => r.url().endsWith("/api/plan"));
    const sent = p.waitForResponse((r) => r.url().endsWith("/api/send"));
    await input.press("Enter");
    const plan = await (await lookup).json();
    expect(plan.formats).toEqual([ext]);
    expect(
      plan.context.filter((x: { kind: string }) => x.kind === "file"),
    ).toHaveLength(2);
    expect((await sent).ok()).toBe(true);
    // On compact screens the editor replaces the chat and renders the extension separately.
    await expect(
      p
        .getByText(/Rückblick(?:\.(?:docx|pptx))?$/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    expect(calls).toEqual(["/api/plan", "/api/send"]);
    expect(errors).toEqual([]);
  });
}

import { test, expect, type Page } from "@playwright/test";
import { login } from "./session";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const modal = (p: Page) => p.getByRole("dialog");
const latest = (p: Page) => p.locator(".mediaActivity .entry").first();

async function open(p: Page) {
  await p.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:18738"
      ? route.continue()
      : route.abort(),
  );
  await login(p);
  if (await button(p, "Navigation öffnen").isVisible())
    await button(p, "Navigation öffnen").click();
  await button(p, "Entdecken").click();
  await button(p, "Medien").click();
  await expect(
    p.getByRole("heading", { name: "Medien erstellen" }),
  ).toBeVisible();
}

async function submit(p: Page, kind = "Bild") {
  const submitted = p.waitForResponse(
    (r) =>
      r.request().method() === "POST" && r.url().endsWith("/api/media/jobs"),
  );
  await button(p, kind + " erzeugen").click();
  const response = await submitted;
  expect(response.ok()).toBe(true);
  await expect(modal(p)).toHaveCount(0);
  return {
    request: response.request().postDataJSON(),
    job: await response.json(),
  };
}

test("edit individual mask, inspect actual size and make a separately reviewed variant", async ({
  page,
}) => {
  await open(page);
  await button(page, "Als Referenz verwenden · Referenz.png").click();
  await page
    .getByLabel("Bildbeschreibung")
    .fill("Nur das gewählte Rechteck umfärben.");
  await page.getByLabel("Ausgabeformat").selectOption("webp");
  await page.getByLabel("Seitenverhältnis").selectOption("1024x1536");
  await page.getByText("Bereich in Prozent eingeben").click();
  await button(page, "Bereich hinzufügen").click();
  await button(page, "Bereich hinzufügen").click();
  await page.getByLabel("Markierung bearbeiten").selectOption("1");
  await button(page, "Bereich löschen").click();
  await page.getByLabel("Markierung bearbeiten").selectOption("0");
  await page.locator(".mediaCoordinates input").nth(2).fill("33");
  await button(page, "Bereich übernehmen").click();
  await expect(page.locator(".mediaDrawing span")).toHaveCount(1);
  await button(page, "Auftrag prüfen").click();
  await expect(modal(page)).toContainText("1 Bild");
  await expect(modal(page)).toContainText("1024x1536");
  const { request: pending } = await submit(page);
  expect(pending.masks).toEqual([{ x: 0.2, y: 0.2, w: 0.33, h: 0.4 }]);
  await expect(latest(page)).toContainText("Fertig");
  await latest(page).getByRole("button", { name: "Öffnen" }).click();
  await expect(modal(page)).toContainText("128 × 96");
  await expect(modal(page)).toContainText("1 Markierung");
  await expect(modal(page)).toContainText("1024 × 1536");
  await expect(modal(page)).toContainText("Synthetic fixture");
  if (process.env.MEDIA_VISUAL_CHECK === "1")
    await page.screenshot({ path: ".local/media-build/size-desktop.png" });
  await button(page, "Überblenden").click();
  const slider = modal(page).getByRole("slider");
  await slider.press("Home");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("1");
  await expect(modal(page).locator(".mediaWipe img")).toHaveCount(2);
  await button(page, "Variante erstellen").click();
  await expect(page.locator(".mediaRef")).toHaveCount(1);
  await expect(page.locator(".mediaRef")).toContainText(".webp");
  await expect(page.getByLabel("Ausgabeformat")).toHaveValue("webp");
  await expect(page.getByLabel("Seitenverhältnis")).toHaveValue("1024x1536");
  await expect(page.locator(".mediaDrawing span")).toHaveCount(0);
  await page
    .getByLabel("Bildbeschreibung")
    .fill("Eine neue Variante erstellen.");
  await button(page, "Auftrag prüfen").click();
  const { request: again } = await submit(page);
  expect(again.references[0].id).not.toBe(pending.references[0].id);
  expect(again.masks).toEqual([]);
  await expect(latest(page)).toContainText("Fertig");
  await page.getByLabel("Herkunft filtern").selectOption("edited");
  await expect(page.locator(".mediaGallery")).not.toContainText("Referenz.png");
  await expect(page.locator(".mediaGallery article").nth(1)).toContainText(
    ".webp",
  );
});

test("mobile gallery comparison is local, preserves reference order and attaches two revisions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByLabel("Bildbeschreibung").fill("Synthetische Farbfläche");
  await button(page, "Auftrag prüfen").click();
  const { job } = await submit(page);
  const jid = job.id;
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/media/jobs/" + jid)).json()).state,
    )
    .toBe("done");
  const name = "Bild-" + jid.slice(0, 8) + ".png";
  let attempts = 0;
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      new URL(r.url()).pathname.startsWith("/api/media/")
    )
      attempts++;
  });
  await page.getByLabel("Herkunft filtern").selectOption("generated");
  await button(page, "Als Referenz verwenden · " + name).click();
  await page.getByLabel("Herkunft filtern").selectOption("upload");
  await button(page, "Als Referenz verwenden · Referenz.png").click();
  await page.getByText("Bereich in Prozent eingeben").click();
  await button(page, "Bereich hinzufügen").click();
  await expect(
    button(page, "Als Hauptbild verwenden · Referenz.png"),
  ).toBeDisabled();
  await button(page, "Letzte Markierung entfernen").click();
  await button(page, "Als Hauptbild verwenden · Referenz.png").click();
  await button(page, "Bilder nebeneinander").click();
  await expect(modal(page)).toContainText("Bild A · Referenz.png · v1");
  await expect(modal(page)).toContainText("Bild B · " + name + " · v1");
  await button(page, "Überblenden").click();
  await expect(modal(page).locator(".mediaWipe img").first()).toBeVisible();
  if (process.env.MEDIA_VISUAL_CHECK === "1")
    await page.screenshot({ path: ".local/media-build/split-mobile.png" });
  expect(
    await modal(page).evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await modal(page)
    .getByRole("button", { name: "Im Chat vergleichen" })
    .click();
  await expect(page.locator(".chiprow")).toContainText("Referenz.png");
  await expect(page.locator(".chiprow")).toContainText(name);
  expect(attempts).toBe(0);
});

test("running video exposes actual progress and provider-confirmed stop", async ({
  page,
}) => {
  await open(page);
  await button(page, "Video").first().click();
  await page
    .getByLabel("Videobeschreibung")
    .fill("Prüfauftrag bis zum Abbruch");
  await button(page, "Auftrag prüfen").click();
  await expect(modal(page)).toContainText("4 s");
  await submit(page, "Video");
  const row = latest(page);
  await expect(row.getByRole("progressbar")).toHaveAttribute("value", "37");
  await expect(row).toContainText("Reserviert");
  await row.getByRole("button", { name: "Abbrechen" }).click();
  await expect(row).toContainText("Gestoppt");
  await expect(row).toContainText("Dienst hat den Abbruch bestätigt.");
  await expect(row).toContainText("Schätzung zählt weiterhin");
  await expect(row.getByRole("button", { name: "Öffnen" })).toHaveCount(0);
});

test("a delayed review response cannot approve changed text", async ({
  page,
}) => {
  await open(page);
  let hold!: () => void;
  let received!: () => void;
  const delayed = new Promise<void>((resolve) => {
    hold = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    received = resolve;
  });
  await page.route("**/api/media/plan", async (route) => {
    const response = await route.fetch();
    received();
    await delayed;
    await route.fulfill({ response });
  });
  const input = page.getByLabel("Bildbeschreibung");
  await input.fill("Erster Entwurf");
  await button(page, "Auftrag prüfen").click();
  await ready;
  await input.fill("Anderer Auftrag");
  hold();
  await expect(page.getByRole("alert")).toContainText(
    "Auftrag nochmals prüfen",
  );
  await expect(modal(page)).toHaveCount(0);
  await button(page, "Auftrag prüfen").click();
  await expect(modal(page)).toContainText("Anderer Auftrag");
  await expect(modal(page)).not.toContainText("Erster Entwurf");
  await button(page, "Zurück").click();
});

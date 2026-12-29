import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";
import { audit, button, composer, isolate } from "../accessibility/support";

async function open(p: Page, name: string) {
  await isolate(p);
  await login(p);
  const errors: string[] = [];
  p.on("pageerror", (err) => errors.push(err.message));
  if (await button(p, "Navigation öffnen").isVisible())
    await button(p, "Navigation öffnen").click();
  await button(p, "Entdecken").click();
  await button(p, "Medien").click();
  await p
    .locator(".mediaGallery")
    .getByRole("button", { name, exact: true })
    .click();
  await button(p, "Zeitleiste öffnen").click();
  const pane = p.getByRole("region", { name: "Medienzeitleiste" }),
    movie = pane.locator("video");
  await expect(pane).toBeVisible();
  await expect
    .poll(() => movie.evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBe(720);
  return { pane, movie, errors };
}

test("Lokales OCR, Chat mit Zeitbeleg und Rücksprung zur richtigen Videosekunde", async ({
  page: p,
}) => {
  const { pane, movie, errors } = await open(p, "Rechnung.webm");
  const sent: string[] = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/timeline/"))
      sent.push(r.url().split("/").at(-1)!);
  });
  await button(p, "Bildtext erkennen").click();
  await button(p, "00:00:00 markieren").click();
  await movie.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 4;
  });
  await button(p, "00:00:04 markieren").click();
  await button(p, "Text lokal erkennen").click();
  await expect(pane.locator(".avOcrText")).toHaveCount(2);
  await expect(pane.locator(".avOcrText").nth(0)).toContainText("4711");
  await expect(pane.locator(".avOcrText").nth(1)).toContainText("385");
  await expect(pane.locator(".avMarks li")).toHaveCount(0);
  expect(sent).toEqual(["preview"]);
  await button(p, "Bildtext speichern").click();
  await expect(pane.locator(".avMarks li")).toHaveCount(2);
  expect(sent).toEqual(["preview", "run"]);
  await button(p, "Nächste Zeitmarke").click();
  await expect(pane.locator("li.chosen")).toContainText("385");
  await expect
    .poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBe(4);
  const filter = pane.getByRole("searchbox");
  await filter.fill("4711");
  await expect(pane.locator(".avMarks li")).toHaveCount(1);
  await button(p, "Alle zeigen").click();
  await expect(pane.locator(".avMarks li")).toHaveCount(2);
  await button(p, "Vorherige Zeitmarke").click();
  await expect(pane.locator("li.chosen")).toContainText("4711");
  await button(p, "00:00:04").click();
  await audit(p, "OCR-Zeitmarke");
  await button(p, "Im Chat verwenden").click();
  await expect(p.locator(".chiprow")).toContainText("Rechnung.webm");
  await composer(p).fill("Welche Summe steht im Video?");
  await composer(p).press("Enter");
  await expect(p.locator(".reply .prose")).toContainText("385");
  const link = p
    .locator(".documentSources")
    .getByRole("button", { name: /Rechnung.webm.*00:00:04/ });
  await expect(link).toBeVisible();
  await expect(link).not.toHaveAccessibleName(/OCR · OCR/);
  await button(p, "Datei schließen").click();
  await link.click();
  await expect(pane.locator(".avMarks li.chosen")).toContainText("385");
  await expect
    .poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBe(4);
  await expect(button(p, "Bildtext erkennen")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Mobil · Videospuren zusammen, Untertitel, Filter, Fortschritt, Pause beim Seitenwechsel", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 740 });
  const { pane, movie, errors } = await open(p, "Mobil.webm");
  await button(p, "Transkribieren").click();
  await button(p, "Versand prüfen").click();
  await expect(pane).toContainText("synthetic-stt");
  await button(p, "Senden und speichern").click();
  await expect(pane.locator(".avMarks li")).toHaveCount(1);
  const mode = () =>
    movie.evaluate((v: HTMLVideoElement) => v.textTracks[0]?.mode);
  await expect.poll(mode).toBe("showing");
  await button(p, "Untertitel einblenden").click();
  await expect.poll(mode).toBe("disabled");
  await button(p, "Untertitel einblenden").click();
  await expect.poll(mode).toBe("showing");
  await pane.getByLabel("Wiedergabetempo").selectOption("1.5");
  await expect
    .poll(() => movie.evaluate((v: HTMLVideoElement) => v.playbackRate))
    .toBe(1.5);
  const range = pane.getByRole("slider", { name: "Wiedergabeposition" });
  await range.press("End");
  await expect
    .poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(5.8);
  await movie.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 1.2;
  });
  await button(p, "Standbilder untersuchen").click();
  await button(p, "00:00:01 markieren").click();
  await button(p, "Versand prüfen").click();
  await button(p, "Senden und speichern").click();
  await expect(pane.locator(".avMarks li")).toHaveCount(2);
  await button(p, "Bildtext erkennen").click();
  await movie.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 4.2;
  });
  await button(p, "00:00:04 markieren").click();
  await button(p, "Text lokal erkennen").click();
  await button(p, "Bildtext speichern").click();
  await expect(pane.locator(".avMarks li")).toHaveCount(3);
  await expect(pane.locator(".avLane")).toHaveCount(3);
  await pane.getByLabel("Art der Zeitmarke").selectOption("ocr");
  await expect(pane.locator(".avMarks li")).toHaveCount(1);
  await expect(pane.locator("li.chosen")).toContainText("385");
  await button(p, "Alle zeigen").click();
  const download = p.waitForEvent("download");
  await button(p, "Untertitel (.vtt)").click();
  expect((await download).suggestedFilename()).toBe("Mobil.webm.vtt");
  await expect
    .poll(() => pane.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeLessThanOrEqual(1);
  await audit(p, "Mobil · Text, Sprache und Bild");
  const player = await movie.elementHandle();
  await movie.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    v.loop = true;
    v.currentTime = 0;
    await v.play();
  });
  expect(await movie.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  await p.locator(".switch").getByRole("button", { name: "Chat" }).click();
  await expect
    .poll(() => player.evaluate((v) => (v as HTMLVideoElement).paused), {
      timeout: 1500,
    })
    .toBe(true);
  await p.locator(".switch").getByRole("button", { name: "Datei" }).click();
  expect(await movie.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await button(p, "Bildtext erkennen").click();
  await movie.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 2;
  });
  await button(p, "00:00:02 markieren").click();
  await p.evaluate(() => {
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      if (String(url).includes("/timeline/preview")) {
        return new Promise<Response>((_, reject) =>
          options?.signal?.addEventListener("abort", () => {
            document.body.dataset.preview = "aborted";
            reject(new DOMException("Test", "AbortError"));
          }),
        );
      }
      return fetch(url, options);
    };
  });
  await button(p, "Text lokal erkennen").click();
  await expect(button(p, "Abbrechen")).toBeVisible();
  await p.locator(".switch").getByRole("button", { name: "Chat" }).click();
  await expect
    .poll(() => p.evaluate(() => document.body.dataset.preview))
    .toBe("aborted");
  await p.locator(".switch").getByRole("button", { name: "Datei" }).click();
  await expect(pane.locator(".avMarks li")).toHaveCount(3);
  await expect(button(p, "Bildtext speichern")).toHaveCount(0);
  expect(errors).toEqual([]);
});

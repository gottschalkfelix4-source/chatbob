import { test, expect, type Page } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";
import { login } from "./research_ui_support";
import { addChatFiles, openAttachment } from "./chatAttachment";

const area = (p: Page) => p.getByRole("region", { name: "Medienzeitleiste" });
const button = (p: Page, name: string) =>
  area(p).getByRole("button", { name, exact: true });
function silence() {
  const n = 34 * 8000 * 2,
    b = Buffer.alloc(44 + n);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}
async function open(p: Page, width: number) {
  const errors: string[] = [],
    requests: string[] = [];
  p.on("pageerror", (err) => errors.push(err.message));
  p.on("request", (r) => {
    if (r.url().includes("/timeline/") && r.method() === "POST")
      requests.push(r.url().split("/").at(-1)!);
  });
  await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
  await login(p);
  return { errors, requests };
}
async function layout(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await area(p).evaluate((el) => el.clientWidth >= el.scrollWidth - 1),
  ).toBe(true);
}
for (const width of [1440, 360]) {
  test(
    "Reviewed speech segments, navigation and caption export " + width,
    async ({ page: p }) => {
      const { errors, requests } = await open(p, width);
      const name = "Zeitmarken-" + width + ".wav";
      await addChatFiles(p, { name, mimeType: "audio/wav", buffer: silence() });
      await openAttachment(p, name);
      await button(p, "Transkribieren").click();
      await expect(p.locator(".editor .docTools")).toHaveCount(0);
      await expect(
        p
          .locator(".editor")
          .getByRole("button", { name: "Vorschau", exact: true }),
      ).toBeVisible();
      await area(p).getByLabel("Gesprochene Sprache").selectOption("de");
      await button(p, "Versand prüfen").click();
      await expect(area(p)).toContainText("2 Anfragen nacheinander");
      await expect(area(p)).toContainText("synthetic-stt");
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/audio-" + width + ".png",
      });
      await button(p, "Zurück").click();
      expect(requests).toEqual(["preview"]);
      await button(p, "Versand prüfen").click();
      await button(p, "Senden und speichern").click();
      await expect(area(p).locator(".avMarks li")).toHaveCount(2);
      await button(p, "00:00:30 – 00:00:34").click();
      await expect
        .poll(() =>
          area(p)
            .locator("audio")
            .evaluate((v: HTMLAudioElement) => Math.floor(v.currentTime)),
        )
        .toBe(30);
      await expect(area(p).locator(".avMarks li.chosen")).toContainText(
        "00:00:30",
      );
      const downloaded = p.waitForEvent("download");
      await button(p, "Untertitel (.vtt)").click();
      const file = await downloaded;
      expect(file.suggestedFilename()).toBe(name + ".vtt");
      expect(readFileSync(await file.path(), "utf8")).toContain(
        "00:00:30.000 --> 00:00:34.000",
      );
      await layout(p);
      expect(requests).toEqual(["preview", "preview", "run"]);
      expect(errors).toEqual([]);
    },
  );
  test(
    "One deliberately chosen synthetic video frame " + width,
    async ({ page: p }) => {
      const fixture = ".local/research-ui/synthetic.webm";
      test.skip(
        !existsSync(fixture),
        "The synthetic video generator needs ffmpeg",
      );
      const { errors, requests } = await open(p, width);
      await addChatFiles(p, {
        name: "Blau-" + width + ".webm",
        mimeType: "video/webm",
        buffer: readFileSync(fixture),
      });
      await openAttachment(p, "Blau-" + width + ".webm");
      await button(p, "Standbilder untersuchen").click();
      const player = area(p).locator("video");
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState))
        .toBeGreaterThan(0);
      await player.evaluate((v: HTMLVideoElement) => {
        v.currentTime = 1.1;
      });
      await button(p, "00:00:01 markieren").click();
      await area(p)
        .getByLabel("Frage pro Standbild")
        .fill("Welche Farbe ist sichtbar?");
      await button(p, "Versand prüfen").click();
      await expect(
        area(p).getByRole("img", { name: "Standbild bei 00:00:01" }),
      ).toBeVisible();
      expect(requests).toEqual(["preview"]);
      await layout(p);
      await p.screenshot({
        path: ".local/research-ui/video-" + width + ".png",
      });
      await button(p, "Senden und speichern").click();
      await expect(area(p).locator(".avMarks li")).toHaveCount(1);
      await expect(area(p).locator(".avMarks li.chosen")).toContainText(
        "00:00:01",
      );
      await layout(p);
      expect(requests).toEqual(["preview", "run"]);
      expect(errors).toEqual([]);
    },
  );
}

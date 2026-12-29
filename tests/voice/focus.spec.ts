import { test, expect } from "@playwright/test";
import { setup, start, burst, button, status, details, real } from "./session";

test("Fokusmodus · Untertitel, Unterbrechung, aktueller Kontext und Verlauf auf dem Handy", async ({
  page: p,
}) => {
  test.skip(real, "Uses only the synthetic speech gateway");
  await p.setViewportSize({ width: 340, height: 670 });
  await p.emulateMedia({ reducedMotion: "reduce" });
  await setup(p);
  let sent = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sent++;
  });
  await p.route("**/api/voice/stt", (r) =>
    r.fulfill({ json: { text: "Was steht auf dem Blatt Planung?" } }),
  );
  await start(p);
  await button(p, "Fokusansicht").click();
  const dialog = p.getByRole("dialog");
  await expect(dialog.locator(".voiceCaption")).toBeVisible();
  await button(p, "Kontext").click();
  await expect(dialog.locator(".focusContext")).toContainText("vosk-small");
  await button(p, "Untertitel").click();
  await burst(p);
  await expect(status(p)).toHaveText("Spreche");
  await expect(dialog.locator(".voiceCaption")).not.toBeEmpty();
  await button(p, "Pause").click();
  await expect(status(p)).toHaveText("Pausiert");
  for (const viewport of [
    { width: 340, height: 670 },
    { width: 667, height: 375 },
  ]) {
    await p.setViewportSize(viewport);
    await expect
      .poll(() =>
        dialog.locator(".voiceButtons button").evaluateAll(
          (buttons) =>
            buttons.length >= 6 &&
            buttons.every((button) => {
              const r = button.getBoundingClientRect();
              return (
                r.left >= 0 &&
                r.right <= innerWidth &&
                r.top >= 0 &&
                r.bottom <= innerHeight
              );
            }),
        ),
      )
      .toBe(true);
  }
  await p.setViewportSize({ width: 340, height: 670 });
  await button(p, "Fortsetzen").click();
  await button(p, "Unterbrechen").click();
  await expect(status(p)).toHaveText("Höre zu");
  await button(p, "Verlauf").click();
  await expect(dialog.locator(".focusQuestion")).toHaveCount(1);
  await expect(dialog.locator(".focusQuestion")).toContainText("Blatt Planung");
  await dialog.locator(".playbackNotes summary").click();
  await expect(dialog.locator(".playbackNotes")).toContainText("Abgespielt");
  await button(p, "Frage im Chat öffnen · 1").click();
  await expect(dialog).toHaveCount(0);
  await expect(p.locator(".question").last()).toBeFocused();
  expect((await details(p)).active).toBe(1);
  await button(p, "Auflegen").click();
  await expect(p.locator(".voiceBox")).toHaveCount(0);
  expect((await details(p)).active).toBe(0);
  await start(p);
  await button(p, "Fokusansicht").click();
  await button(p, "Verlauf").click();
  await expect(dialog.locator(".focusQuestion")).toHaveCount(0);
  await button(p, "Auflegen").click();
  expect(sent).toBe(1);
});

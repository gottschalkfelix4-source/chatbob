import { test, expect, type Page } from "@playwright/test";
import { resolve } from "node:path";
import {
  setup,
  start,
  status,
  burst,
  details,
  button,
  question,
  minimize,
} from "../voice/session";

const gate = "http://127.0.0.1:18462/";
const target =
  process.env.CHATBOB_VOICE_SCREENSHOTS === "1"
    ? "docs/screens/voice"
    : ".local/voice_shots-checks/screens";
async function shot(p: Page, name: string) {
  const size = p.viewportSize()!,
    variant = size.width < 700 ? "mobile" : "desktop";
  await p.mouse.move(size.width - 2, size.height - 2);
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            Number.isFinite(a.effect?.getComputedTiming().endTime),
        )
        .map((a) => a.finished),
    );
  });
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(size.width);
  if (await p.locator(".voiceBox").count()) {
    await expect(button(p, "Auflegen")).toBeInViewport({ ratio: 0.95 });
    expect(
      await p.locator(".voiceButtons button").evaluateAll((buttons) =>
        buttons.every((b) => {
          const r = b.getBoundingClientRect();
          return (
            r.left >= 0 &&
            r.right <= innerWidth &&
            r.top >= 0 &&
            r.bottom <= innerHeight
          );
        }),
      ),
    ).toBe(true);
  }
  await p.screenshot({
    path: resolve(import.meta.dirname, "../..", target, variant, name + ".png"),
    scale: "css",
    animations: "allow",
  });
}

async function lightShot(p: Page, name: string) {
  await p.emulateMedia({ colorScheme: "light" });
  await expect(p.locator("html")).toHaveAttribute("data-theme", "light");
  await shot(p, name + "-light");
  await p.emulateMedia({ colorScheme: "dark" });
  await expect(p.locator("html")).toHaveAttribute("data-theme", "dark");
}

for (const variant of ["desktop", "mobile"])
  test.describe(variant, () => {
    const mobile = variant === "mobile";
    test.use({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    test("Diktat, Sprachchat, Unterbrechung und Verlauf mit synthetischen Testquellen", async ({
      page: p,
      request,
    }) => {
      const report = async () =>
        await (await request.get(gate + "checks")).json();
      const previous = await report();
      expect((await request.get(gate + "finish")).ok()).toBe(true);
      await setup(p, true);
      const sent: string[] = [];
      p.on("request", (r) => {
        if (r.url().endsWith("/api/send")) sent.push(r.url());
      });
      await start(p, "Diktieren");
      await burst(p, 5350);
      await expect(
        p.locator('.voiceBox[data-input="partial"] .voiceCaption'),
      ).toContainText("Fasse die wichtigsten Punkte");
      await shot(p, "dictation");
      await expect(question(p)).toHaveValue(
        "Fasse die wichtigsten Punkte für den Workshop zusammen.",
      );
      expect(sent).toHaveLength(0);
      expect((await details(p)).active).toBe(0);
      await shot(p, "draft");
      await lightShot(p, "draft");
      await expect(question(p)).toHaveValue(
        "Fasse die wichtigsten Punkte für den Workshop zusammen.",
      );
      await question(p).fill("");
      await p.locator(".modelChoose").click();
      await button(p, "Alle Modelle & Vergleich").click();
      await p
        .getByRole("dialog")
        .getByRole("button", { name: /Büromodell/ })
        .first()
        .click();
      await expect(p.locator(".modelChoose")).toContainText("Büromodell");
      await start(p);
      const orb = p.locator(".voiceDialog .voiceOrb:visible");
      await expect(orb).toHaveAttribute("data-state", "listen");
      await shot(p, "listening");
      await button(p, "Mikrofon stummschalten").click();
      await expect(orb).toHaveAttribute("data-state", "muted");
      expect((await details(p)).active).toBe(0);
      await shot(p, "muted");
      await button(p, "Mikrofon einschalten").click();
      await expect(orb).toHaveAttribute("data-state", "listen");
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      await p.route(
        "**/api/voice/stt",
        async (r) => {
          await waiting;
          await r.fallback();
        },
        { times: 1 },
      );
      await burst(p);
      try {
        await expect(orb).toHaveAttribute("data-state", "process");
        await shot(p, "transcription");
      } finally {
        release();
      }
      await expect(status(p)).toHaveText("Spreche");
      await expect(orb).toHaveAttribute("data-state", "speak");
      await expect(p.locator(".voiceDialog .voiceCaption")).toContainText(
        "Plane zehn Minuten",
      );
      await shot(p, "conversation");
      await button(p, "Pause").click();
      await expect(orb).toHaveAttribute("data-state", "paused");
      await shot(p, "paused");
      await button(p, "Fortsetzen").click();
      await expect(orb).toHaveAttribute("data-state", "speak");
      const count = (await details(p)).pauses;
      // Give the virtual audio clock time to advance before talking over it.
      await p.waitForTimeout(1450);
      await burst(p, 1900);
      await expect
        .poll(async () => (await details(p)).pauses)
        .toBeGreaterThan(count);
      await expect(p.locator(".focusInterrupted")).toBeVisible();
      await shot(p, "interruption");
      await expect(p.locator(".voiceDialog .voiceCaption")).toContainText(
        "Dann reichen",
      );
      await minimize(p);
      await expect(status(p)).toHaveText("Spreche");
      await shot(p, "compact");
      await lightShot(p, "compact");
      await expect(status(p)).toHaveText("Spreche");
      await button(p, "Fokusansicht").click();
      await button(p, "Verlauf").click();
      await expect(p.locator(".focusQuestion")).toHaveCount(2);
      const notes = p.locator(".voiceDialog .playbackNotes");
      await notes.locator("summary").click();
      await expect(notes).toContainText("Nur als Text erzeugt");
      await expect(notes).not.toContainText("Noch kein Text");
      await shot(p, "history");
      await button(p, "Auflegen").click();
      await expect(p.locator(".voiceBox")).toHaveCount(0);
      expect((await details(p)).active).toBe(0);
      expect(sent).toHaveLength(2);
      const after = await report();
      expect(after.peak).toBe(1);
      expect(after.models.slice(previous.models.length)).toEqual([
        "budget-lab",
        "budget-lab",
      ]);
      expect(
        after.calls
          .slice(previous.calls.length)
          .filter((x: string) => x.endsWith("/transcriptions")),
      ).toHaveLength(4);
    });
  });

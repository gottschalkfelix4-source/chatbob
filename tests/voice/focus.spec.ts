import { test, expect, type Page } from "@playwright/test";
import {
  setup,
  start,
  burst,
  button,
  status,
  details,
  minimize,
  question,
  real,
} from "./session";

const orb = (p: Page) => p.locator(".voiceBox .voiceOrb:visible").last();

// Sample the rendered center only. Audio meters, labels, a changing shadow and
// the focus transition must not be enough to pass as a moving sphere.
async function frame(p: Page) {
  const box = await orb(p).boundingBox();
  if (!box || Math.min(box.width, box.height) < 70)
    throw Error("Fokuskugel zu klein");
  const side = Math.floor(Math.min(box.width, box.height) * 0.65);
  const png = await p.screenshot({
    animations: "allow",
    scale: "css",
    clip: {
      x: Math.round(box.x + (box.width - side) / 2),
      y: Math.round(box.y + (box.height - side) / 2),
      width: side,
      height: side,
    },
  });
  return p.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const ctx = new OffscreenCanvas(32, 32).getContext("2d")!;
    ctx.drawImage(image, 0, 0, 32, 32);
    image.close();
    return Array.from(ctx.getImageData(0, 0, 32, 32).data);
  }, png.toString("base64"));
}

function changedPixels(a: number[], b: number[]) {
  let changed = 0;
  for (let i = 0; i < a.length; i += 4)
    if (
      Math.abs(a[i] - b[i]) +
        Math.abs(a[i + 1] - b[i + 1]) +
        Math.abs(a[i + 2] - b[i + 2]) >
      6
    )
      changed++;
  return changed;
}

test("Sprachkugel · Bewegung, reduzierte Bewegung und Rückkehr in denselben Anruf", async ({
  page: p,
}) => {
  test.skip(real, "Uses a silent synthetic microphone");
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await setup(p);
  await start(p);
  await expect(orb(p)).toHaveAttribute("data-state", "listen");
  await expect(orb(p).locator("canvas,svg").first()).toBeVisible();
  await p.waitForTimeout(500);
  // Two independent intervals guard against a one-off entrance effect.
  for (let i = 0; i < 2; i++) {
    const baseline = await frame(p);
    await expect
      .poll(async () => changedPixels(baseline, await frame(p)), {
        intervals: [170, 250, 350],
        timeout: 3000,
      })
      .toBeGreaterThan(35);
  }
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.waitForTimeout(500);
  const still = await frame(p);
  expect(new Set(still).size).toBeGreaterThan(12);
  for (const ms of [220, 360]) {
    await p.waitForTimeout(ms);
    expect(changedPixels(still, await frame(p))).toBeLessThan(3);
  }
  await button(p, "Mikrofon stummschalten").click();
  await expect(orb(p)).toHaveAttribute("data-state", "muted");
  await button(p, "Mikrofon einschalten").click();
  await minimize(p);
  await expect(orb(p)).toHaveAttribute("data-state", "listen");
  expect((await orb(p).boundingBox())!.width).toBeLessThan(70);
  await button(p, "Fokusansicht").click();
  await expect(p.locator(".voiceDialog .voiceCaption")).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(p.locator(".voiceDialog")).toHaveCount(0);
  expect(await details(p)).toMatchObject({ asked: 1, active: 1 });
  await button(p, "Fokusansicht").click();
  await button(p, "Auflegen").click();
  await expect(p.locator(".voiceDialog,.voiceBox,.voiceOrb")).toHaveCount(0);
  await expect(question(p)).toBeEditable();
  expect(await details(p)).toMatchObject({ asked: 1, tracks: ["ended"] });
});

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
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await p.route("**/api/voice/stt", async (r) => {
    await ready;
    await r.fulfill({ json: { text: "Was steht auf dem Blatt Planung?" } });
  });
  await start(p);
  const dialog = p.getByRole("dialog");
  await expect(orb(p)).toBeInViewport({ ratio: 0.95 });
  await expect(orb(p)).toHaveAttribute("data-state", "listen");
  await expect(dialog.locator(".voiceCaption")).toBeVisible();
  await button(p, "Kontext").click();
  await expect(dialog.locator(".focusContext")).toContainText("vosk-small");
  await button(p, "Untertitel").click();
  const spoken = p.waitForRequest("**/api/voice/tts");
  await burst(p);
  try {
    await expect(orb(p)).toHaveAttribute("data-state", "process");
  } finally {
    release();
  }
  await expect(status(p)).toHaveText("Spreche");
  await expect(orb(p)).toHaveAttribute("data-state", "speak");
  const firstSegment = (await spoken).postDataJSON().text;
  expect(firstSegment).toBeTruthy();
  await expect(dialog.locator(".voiceCaption")).toHaveText(firstSegment);
  await expect(dialog.locator(".voiceCaption")).toHaveAttribute("aria-live","off");
  await button(p, "Pause").click();
  await expect(status(p)).toHaveText("Pausiert");
  await expect(orb(p)).toHaveAttribute("data-state", "paused");
  await expect(dialog.locator(".voiceCaption")).toHaveText(firstSegment);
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
  await expect(orb(p)).toHaveAttribute("data-state", "listen");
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
  await button(p, "Verlauf").click();
  await expect(dialog.locator(".focusQuestion")).toHaveCount(0);
  await button(p, "Auflegen").click();
  expect(sent).toBe(1);
});

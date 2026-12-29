import { test, expect, type Page } from "@playwright/test";
import {
  setup,
  real,
  details,
  start,
  button,
  status,
  question,
  burst,
  minimize,
} from "./session";

test.skip(real, "Only synthetic device and speech fixtures");
const fallback = (p: Page) => button(p, "Einmal mit Standardmikrofon starten");

test("T16 · HTTP, Website-Richtlinie und fehlende Browserfunktion vor dem Mikrofonzugriff unterscheiden", async ({
  page: p,
}) => {
  await setup(p);
  await p.evaluate(() => {
    Object.defineProperty(window, "isSecureContext", {
      value: false,
      configurable: true,
    });
  });
  await button(p, "Diktieren").click();
  await expect(p.locator(".voiceBox")).toContainText("HTTPS oder localhost");
  await p.evaluate(() => {
    Object.defineProperty(window, "isSecureContext", {
      value: true,
      configurable: true,
    });
    Object.defineProperty(document, "permissionsPolicy", {
      value: { allowsFeature: () => false },
      configurable: true,
    });
  });
  await button(p, "Diktieren").click();
  await expect(p.locator(".voiceBox")).toContainText("Website-Richtlinie");
  await p.evaluate(() => {
    Object.defineProperty(document, "permissionsPolicy", {
      value: { allowsFeature: () => true },
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: undefined,
    });
  });
  await button(p, "Diktieren").click();
  await expect(p.locator(".voiceBox")).toContainText(
    "Browser stellt keinen Mikrofonzugriff",
  );
  await expect(p.locator(".voiceBox")).not.toContainText("HTTPS");
  expect((await details(p)).asked).toBe(0);
  await expect(question(p)).toBeEditable();
  await expect(p.getByRole("dialog")).toHaveCount(0);
});

test("T16 · belegtes Mikrofon, kein Gerät und alte Gerätewahl, nur ein bewusster Standardstart", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 320, height: 640 });
  await setup(p);
  await p.evaluate(() => {
    (window as any).voiceTest.failName = "NotReadableError";
  });
  await button(p, "Sprachchat").click();
  await expect(p.locator(".voiceBox")).toContainText("Mikrofon belegt");
  await expect(fallback(p)).toHaveCount(0);
  await p.evaluate(() => {
    (window as any).voiceTest.failName = "NotFoundError";
  });
  await button(p, "Sprachchat").click();
  await expect(p.locator(".voiceBox")).toContainText("Kein Mikrofon gefunden");
  await expect(fallback(p)).toHaveCount(0);
  await p.evaluate(async () => {
    const d = (window as any).voiceTest;
    d.failName = "";
    d.missing = true;
    const user = (await (await fetch("/api/boot")).json()).user;
    localStorage.setItem("bob.microphone." + user.id, "gone-test-device");
  });
  await button(p, "Sprachchat").click();
  await expect(fallback(p)).toBeVisible();
  expect(
    await p
      .locator(".voiceBox")
      .evaluate((el) => el.clientWidth >= el.scrollWidth),
  ).toBe(true);
  expect(await details(p)).toMatchObject({ asked: 3, active: 0 });
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await fallback(p).click();
  await expect(status(p)).toHaveText("Höre zu");
  expect(await details(p)).toMatchObject({ asked: 4, active: 1 });
  await button(p, "Auflegen").click();
  await button(p, "Diktieren").click();
  await expect(fallback(p)).toBeVisible();
  expect(await details(p)).toMatchObject({ asked: 5, active: 0 });
  await fallback(p).click();
  await expect(status(p)).toHaveText("Höre zu");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  const sent = p.waitForRequest("**/api/voice/stt");
  await burst(p);
  const data = (await sent).postDataBuffer()!;
  expect(data.includes("gone-test-device")).toBe(false);
  const i = data.indexOf("RIFF");
  expect(i).toBeGreaterThan(0);
  expect(data.readUInt32LE(i + 24)).toBeLessThanOrEqual(48000);
  await expect(question(p)).toHaveValue(/Was steht/);
  expect(await details(p)).toMatchObject({
    asked: 6,
    active: 0,
    tracks: ["ended", "ended"],
  });
  await question(p).fill("");
});

test("T16 · Browserfreigabe abwarten, Gerätetrennung beendet den laufenden Anruf", async ({
  page: p,
}) => {
  await setup(p);
  await p.evaluate(() => {
    (window as any).voiceTest.delay = true;
  });
  await button(p, "Sprachchat").click();
  await expect.poll(async () => (await details(p)).asked).toBe(1);
  await expect(p.locator(".focusWho")).toHaveText("Warte auf Mikrofon");
  await expect(p.locator(".voiceCaption")).toContainText("Mikrofonzugriff");
  await p.evaluate(() => {
    (window as any).voiceTest.release();
  });
  await expect(status(p)).toHaveText("Höre zu");
  await p.evaluate(() => {
    (window as any).voiceTest.tracks[0].dispatchEvent(new Event("ended"));
  });
  await expect(p.locator(".voiceBox")).toContainText("Mikrofon getrennt");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(question(p)).toBeEditable();
  expect(await details(p)).toMatchObject({
    asked: 1,
    active: 0,
    tracks: ["ended"],
  });
});

test("Sprechtaste · kein Ton vor dem Drücken oder nach Abbruch, keine Frage bei Fokusverlust", async ({
  page: p,
}) => {
  await setup(p);
  let uploads = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/api/voice/stt")) uploads++;
  });
  await p.evaluate(() => {
    (window as any).voiceTest.echo = false;
  });
  await start(p);
  expect((await details(p)).active).toBe(0);
  const hold = button(p, "Zum Sprechen halten");
  await hold.focus();
  await p.keyboard.down("Space");
  await burst(p);
  await expect(p.locator(".voiceBox")).toHaveAttribute(
    "data-input",
    "recording",
  );
  expect((await details(p)).active).toBe(1);
  await p.waitForTimeout(220);
  await button(p, "Lautsprecher").focus();
  await p.keyboard.up("Space");
  await expect(p.locator(".voiceBox")).toHaveAttribute("data-input", "idle");
  expect((await details(p)).active).toBe(0);
  await p.waitForTimeout(420);
  expect(uploads).toBe(0);
  await button(p, "Auflegen").click();
});

test("Teilaufnahme im Diktat · vorläufig kennzeichnen und nur die Korrektur einfügen", async ({
  page: p,
}) => {
  await setup(p, true);
  let calls = 0;
  await p.route("**/api/voice/stt", (r) =>
    r.fulfill({
      json: { text: ++calls === 1 ? "Um halb drei" : "Um halb vier." },
    }),
  );
  await question(p).fill("Planung");
  await start(p, "Diktieren");
  await burst(p, 4800);
  await expect(p.locator(".voiceCaption")).toContainText("vorläufig");
  await expect(p.locator(".voiceCaption")).toHaveAttribute("aria-live","off");
  await expect(p.locator(".voiceCaption")).toContainText("Um halb drei");
  await expect(question(p)).toHaveValue("Planung");
  await expect(question(p)).toHaveValue("Planung Um halb vier.");
  expect(calls).toBe(2);
  await expect(p.locator(".question")).toHaveCount(0);
  const saved = p.waitForResponse(
    (r) =>
      r.url().includes("/api/drafts/") &&
      r.request().method() === "PUT" &&
      !r.request().postDataJSON().text &&
      r.ok(),
  );
  await question(p).fill("");
  await saved;
});

test("Späte Teiltranskription überschreibt keine abschließende Frage", async ({
  page: p,
}) => {
  await setup(p, true);
  let release!: () => void,
    finished = false;
  const pending = new Promise<void>((r) => {
    release = r;
  });
  let calls = 0;
  await p.evaluate(() => {
    (window as any).voiceTest.ignoreAbort = true;
  });
  await p.route("**/api/voice/stt", async (r) => {
    if (++calls === 1) {
      await pending;
      await r.fulfill({ json: { text: "Alte Fassung." } });
      finished = true;
    } else await r.fulfill({ json: { text: "Eine endgültige Frage." } });
  });
  await start(p);
  await burst(p, 4200);
  try {
    await expect(status(p)).toHaveText("Spreche");
    await expect(p.locator(".question .bubble")).toHaveText(
      "Eine endgültige Frage.",
    );
  } finally {
    release();
  }
  await expect.poll(() => finished).toBe(true);
  await p.waitForTimeout(300);
  expect(calls).toBe(2);
  await expect(p.locator(".question")).toHaveCount(1);
  await expect(p.locator(".voiceBox")).not.toContainText("Alte Fassung.");
  await button(p, "Auflegen").click();
});

test("Kamera und Bildschirm · Sprachspur bei der lokalen Bildvorschau pausieren", async ({
  page: p,
}) => {
  await setup(p);
  let submissions = 0;
  p.on("request", (r) => {
    if (/\/api\/(files\/new|send|plan|voice\/stt)$/.test(r.url()))
      submissions++;
  });
  await start(p);
  await minimize(p);
  await p.evaluate(() => {
    // Both video sources are entirely synthetic. The test substitutes these
    // functions before opening a preview, with no route to a physical device.
    const d = (window as any).voiceTest;
    d.captures = [];
    const create = async (options: MediaStreamConstraints) => {
      if (options.audio !== false) throw Error("Video only");
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#5382c9";
      const video = canvas.captureStream(10);
      const track = video.getVideoTracks()[0];
      d.captures.push(track);
      const timer = window.setInterval(() => {
        if (track.readyState !== "live") {
          clearInterval(timer);
          return;
        }
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 100);
      return video;
    };
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: create,
    });
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
      value: create,
    });
  });
  for (const [open, startVideo] of [
    ["Foto aufnehmen", "Kamera starten"],
    ["Bildschirmfoto aufnehmen", "Bildschirm auswählen"],
  ]) {
    await button(p, "Anhänge und Werkzeuge").click();
    await button(p, open).click();
    await expect.poll(async () => (await details(p)).active).toBe(0);
    await button(p, startVideo).click();
    await expect(button(p, "Einzelbild aufnehmen")).toBeEnabled();
    await burst(p, 350);
    await button(p, "Einzelbild aufnehmen").click();
    await expect(p.getByAltText("Ausgewähltes Einzelbild")).toBeVisible();
    expect(
      await p.evaluate(
        () => (window as any).voiceTest.captures.at(-1).readyState,
      ),
    ).toBe("ended");
    expect((await details(p)).active).toBe(0);
    await p.waitForTimeout(500);
    if (open === "Bildschirmfoto aufnehmen")
      await p.evaluate(() => window.dispatchEvent(new Event("bob:hangup")));
    await p.keyboard.press("Escape");
    await expect(p.locator(".captureDialog")).toHaveCount(0);
    if (open === "Foto aufnehmen")
      expect(await details(p)).toMatchObject({ active: 1, asked: 1 });
  }
  expect(submissions).toBe(0);
  expect(await details(p)).toMatchObject({
    asked: 1,
    active: 0,
    tracks: ["ended"],
  });
  await expect(p.locator(".voiceBox")).toHaveCount(0);
});

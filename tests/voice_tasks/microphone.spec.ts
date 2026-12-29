import { test, expect, type Page } from "@playwright/test";
import {
  setup,
  start,
  button,
  burst,
  details,
  question,
} from "../voice/session";
import { audit } from "../accessibility/support";

const later = (p: Page, seconds = 0) =>
  p.clock.setFixedTime(
    new Date(Date.parse("2031-02-25T10:00:00Z") + seconds * 1000),
  );
async function closed(p: Page) {
  await expect(p.locator(".voiceBox")).toHaveCount(0);
  await expect(p.getByText(/Mikrofon automatisch ausgeschaltet/)).toBeVisible();
  expect(await details(p)).toMatchObject({
    asked: 1,
    active: 0,
    tracks: ["ended"],
  });
  await expect(question(p)).toBeEditable();
}

test("Fokus mobil · deutliche Warnung, nur auf Wunsch verlängern und danach tatsächlich auflegen", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 360, height: 650 });
  await setup(p);
  await question(p).fill("");
  await later(p);
  const traffic: string[] = [];
  p.on("request", (r) => {
    if (/\/api\/(voice\/stt|plan|send)$/.test(r.url())) traffic.push(r.url());
  });
  await start(p);
  await later(p, 106);
  const extend = button(p, "Mehr Zeit");
  await expect(extend).toBeInViewport({ ratio: 0.95 });
  await expect(button(p, "Auflegen")).toBeInViewport({ ratio: 0.95 });
  await audit(p, "Sprachchat · Abschaltwarnung");
  await extend.press("Enter");
  await expect(extend).toHaveCount(0);
  await later(p, 140);
  expect(await details(p)).toMatchObject({ asked: 1, active: 1 });
  await later(p, 209);
  await expect(extend).toBeVisible();
  await later(p, 230);
  await closed(p);
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
  expect(traffic).toEqual([]);
  expect((await details(p)).asked).toBe(1);
});

test("Diktat · verspätete Antwort nach Zeitlimit bleibt verworfen, vorhandener Entwurf erhalten", async ({
  page: p,
}) => {
  await setup(p);
  await question(p).fill("");
  await later(p);
  const text = "Bleibt im Entwurf.";
  await question(p).fill(text);
  await p.evaluate(() => {
    (window as any).voiceTest.ignoreAbort = true;
  });
  let release!: () => void;
  const waiting = new Promise<void>((r) => {
    release = r;
  });
  await p.route("**/api/voice/stt", async (r) => {
    await waiting;
    await r.fulfill({ json: { text: "Zu spät" } });
  });
  await start(p, "Diktieren");
  const started = p.waitForRequest("**/api/voice/stt");
  await burst(p);
  await started;
  const response = p.waitForResponse("**/api/voice/stt");
  try {
    await later(p, 125);
    await closed(p);
  } finally {
    release();
  }
  expect((await response).ok()).toBe(true);
  await expect(question(p)).toHaveValue(text);
  expect((await details(p)).plays).toBe(0);
});

test("Verspätete Browserfreigabe nach Aufnahmelimit erzeugt keine neue Sitzung", async ({
  page: p,
}) => {
  await setup(p);
  await question(p).fill("");
  await later(p);
  await p.evaluate(() => {
    (window as any).voiceTest.delay = true;
  });
  await button(p, "Sprachchat").click();
  await expect.poll(async () => (await details(p)).asked).toBe(1);
  await later(p, 125);
  await expect(p.locator(".voiceBox")).toHaveCount(0);
  await p.evaluate(() => {
    (window as any).voiceTest.release();
  });
  await expect.poll(async () => (await details(p)).tracks).toEqual(["ended"]);
  expect((await details(p)).active).toBe(0);
});

test("Stummgeschaltetes Mikrofon bleibt nach Zeitlimit und erneutem Seitenfokus aus", async ({
  page: p,
}) => {
  await setup(p);
  await question(p).fill("");
  await later(p);
  await start(p);
  await button(p, "Mikrofon stummschalten").click();
  expect((await details(p)).active).toBe(0);
  await later(p, 121);
  await closed(p);
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect((await details(p)).asked).toBe(1);
});

test("Die absolute Aufnahmegrenze gilt trotz fortgesetzter Bedienung, ein Neustart bleibt möglich", async ({
  page: p,
}) => {
  await setup(p);
  await question(p).fill("");
  await later(p);
  await start(p);
  for (let step = 1; step <= 11; step++) {
    await later(p, step * 105);
    await button(
      p,
      step % 2 ? "Mikrofon stummschalten" : "Mikrofon einschalten",
    ).click();
  }
  await later(p, 1185);
  await expect(button(p, "Mehr Zeit")).toBeVisible();
  await button(p, "Mikrofon einschalten").click();
  await expect(button(p, "Mehr Zeit")).toBeVisible();
  await later(p, 1201);
  await closed(p);
  await start(p);
  expect(await details(p)).toMatchObject({
    asked: 2,
    tracks: ["ended", "live"],
    active: 1,
  });
  await button(p, "Auflegen").click();
  expect(await details(p)).toMatchObject({
    asked: 2,
    tracks: ["ended", "ended"],
    active: 0,
  });
});

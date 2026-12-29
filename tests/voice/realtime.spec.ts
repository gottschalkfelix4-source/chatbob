import { test, expect, type Page } from "@playwright/test";
import { login, shot } from "../ui/support";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const status = (p: Page) => p.locator(".directState");
const state = (p: Page) =>
  p.evaluate(() => {
    const d = (window as any).directTest;
    return {
      asked: d.asked,
      stops: d.stops,
      plays: d.plays,
      partial: d.partial,
      active: d.tracks.filter(
        (track: MediaStreamTrack) =>
          track.enabled && track.readyState === "live",
      ).length,
      ended: d.tracks.filter(
        (track: MediaStreamTrack) => track.readyState === "ended",
      ).length,
    };
  });
async function setup(p: Page) {
  await p.addInitScript(() => {
    const d = ((window as any).directTest = {
      asked: 0,
      tracks: [],
      stops: 0,
      plays: 0,
      partial: false,
      deny: false,
      late: false,
      echo: true,
    } as any);
    // Only a silent, private MediaStreamDestination receives oscillator data.
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        enumerateDevices: async () => [],
        async getUserMedia(options: MediaStreamConstraints) {
          ++d.asked;
          d.options = options;
          if (d.missing && (options.audio as MediaTrackConstraints).deviceId)
            throw new DOMException(
              "Synthetic device problem",
              "OverconstrainedError",
            );
          if (d.deny) throw new DOMException("Denied", "NotAllowedError");
          const ctx = new AudioContext(),
            sink = ctx.createMediaStreamDestination(),
            osc = ctx.createOscillator(),
            gain = ctx.createGain();
          const track = sink.stream.getAudioTracks()[0];
          Object.defineProperty(track, "getSettings", {
            value: () => ({ echoCancellation: d.echo }),
          });
          const stop = track.stop.bind(track);
          track.stop = () => {
            stop();
            void ctx.close();
          };
          gain.gain.value = 0;
          osc.connect(gain);
          gain.connect(sink);
          osc.start();
          d.tracks.push(track);
          d.input = gain;
          d.source = ctx;
          d.sink = sink;
          if (d.late)
            await new Promise<void>((resolve) => {
              d.release = resolve;
            });
          return sink.stream;
        },
      },
    });
    const start = AudioBufferSourceNode.prototype.start,
      stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...args: [number?]) {
      d.plays++;
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function () {
      d.stops++;
      return stop.call(this);
    };
    new MutationObserver(() => {
      if (document.querySelector(".directTranscript [data-final=false]"))
        d.partial = true;
    }).observe(document, { subtree: true, childList: true });
  });
  await p.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname !== "127.0.0.1")
      return route.abort();
    return route.continue();
  });
  const traffic = { leases: 0, commits: 0, cancels: 0, played: 0, packets: 0 };
  p.on("websocket", (ws) => {
    expect(new URL(ws.url()).hostname).toBe("127.0.0.1");
    if (!ws.url().endsWith("/api/voice/realtime")) return;
    traffic.leases++;
    ws.on("framesent", ({ payload }) => {
      if (typeof payload === "string") {
        if (payload === "commit") traffic.commits++;
        if (payload.startsWith("cancel:")) traffic.cancels++;
        if (payload.startsWith("played:")) traffic.played++;
      } else {
        expect(payload.length).toBe(960);
        traffic.packets++;
      }
    });
    ws.on("framereceived", ({ payload }) => {
      if (typeof payload === "string")
        expect(payload).not.toContain("synthetic-ws-test-only");
    });
  });
  await login(p);
  return traffic;
}

async function start(p: Page, active = 1) {
  await button(p, "Echtzeitgespräch").click();
  await expect(status(p)).toHaveText("Höre zu");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(p.locator(".directTarget")).toContainText("voice-test");
  await expect(p.locator(".directTarget")).toContainText("Extern");
  expect((await state(p)).asked).toBe(1);
  expect((await state(p)).active).toBe(active);
}
async function burst(p: Page, ms = 330) {
  await p.evaluate((ms) => {
    const d = (window as any).directTest;
    d.input.gain.value = 0.35;
    setTimeout(() => {
      d.input.gain.value = 0;
    }, ms);
  }, ms);
}

test("silent realtime session releases the microphone even without a socket", async ({
  page: p,
}) => {
  const flow = await setup(p);
  const startTime = new Date("2031-03-26T14:00:00Z");
  await p.clock.setFixedTime(startTime);
  await start(p);
  await p.clock.setFixedTime(new Date(startTime.getTime() + 105000));
  await expect(button(p, "Mehr Zeit")).toBeVisible();
  await p.clock.setFixedTime(new Date(startTime.getTime() + 121000));
  await expect(p.locator(".directVoice")).toHaveCount(0);
  expect(await state(p)).toMatchObject({ asked: 1, active: 0, ended: 1 });
  expect(flow.leases).toBe(0);
});

test("one click, corrected partial captions, interruption and second round", async ({
  page: p,
}) => {
  const flow = await setup(p);
  expect((await state(p)).asked).toBe(0);
  expect(flow.leases).toBe(0);
  await start(p);
  expect(flow.leases).toBe(0);
  await burst(p);
  await expect(status(p)).toHaveText("Chatbob spricht");
  await expect(p.locator(".directTranscript")).toContainText("Zwei plus drei?");
  await expect(p.locator(".directTranscript")).toHaveAttribute(
    "aria-live",
    "off",
  );
  await expect(p.locator(".directTranscript")).toContainText("Das sind fünf.");
  expect((await state(p)).partial).toBe(true);
  expect(flow.commits).toBe(1);
  if (process.env.CHATBOB_REALTIME_SCREENSHOTS) await shot(p, "realtime");
  await burst(p);
  await expect.poll(async () => (await state(p)).stops).toBe(1);
  await expect.poll(() => flow.commits).toBe(2);
  await expect(status(p)).toHaveText("Höre zu");
  expect(flow.cancels).toBe(1);
  expect(flow.played).toBe(1);
  expect(flow.leases).toBe(2);
  expect(flow.packets).toBeGreaterThan(30);
  expect((await state(p)).plays).toBe(2);
  await button(p, "Auflegen").click();
  expect((await state(p)).ended).toBe(1);
  await expect(p.locator(".directVoice")).toHaveCount(0);
  await expect(p.locator(".chat")).toContainText("Zwei plus drei?");
});

test("mobile echo fallback, press, silent playback and explicit microphone mute", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 390, height: 844 });
  const flow = await setup(p);
  await p.evaluate(() => {
    (window as any).directTest.echo = false;
  });
  await start(p, 0);
  expect(
    await p
      .locator(".directVoice")
      .evaluate((n) => n.scrollWidth <= n.clientWidth),
  ).toBe(true);
  await expect(p.locator(".directStage")).toContainText("Echounterdrückung");
  if (process.env.CHATBOB_REALTIME_SCREENSHOTS) await shot(p, "realtime");
  await button(p, "Ton ausschalten").click();
  await burst(p);
  await p.waitForTimeout(600);
  expect(flow.leases).toBe(0);
  const hold = button(p, "Gedrückt halten");
  await hold.focus();
  await p.keyboard.down("Space");
  await expect(status(p)).toHaveText("Du sprichst");
  expect((await state(p)).active).toBe(1);
  await p.waitForTimeout(240);
  await p.keyboard.up("Space");
  expect((await state(p)).active).toBe(0);
  await expect(p.locator(".directTranscript")).toContainText("Das sind fünf.");
  await expect(status(p)).toHaveText("Höre zu");
  expect((await state(p)).plays).toBe(0);
  expect(flow.played).toBe(1);
  await button(p, "Mikrofon stumm").click();
  expect((await state(p)).active).toBe(0);
  await button(p, "Auflegen").click();
  expect((await state(p)).ended).toBe(1);
});

test("late permission and rejection never start an upstream turn", async ({
  page: p,
}) => {
  const flow = await setup(p);
  await p.evaluate(() => {
    (window as any).directTest.late = true;
  });
  await button(p, "Echtzeitgespräch").click();
  await expect.poll(async () => (await state(p)).asked).toBe(1);
  await button(p, "Auflegen").click();
  await p.evaluate(() => {
    (window as any).directTest.release();
  });
  await expect.poll(async () => (await state(p)).ended).toBe(1);
  await p.evaluate(() => {
    (window as any).directTest.deny = true;
  });
  await button(p, "Echtzeitgespräch").click();
  await expect(p.getByRole("alert")).toContainText("Mikrofon gesperrt");
  expect(flow.leases).toBe(0);
  expect((await state(p)).active).toBe(0);
});

test("pagehide stops all output and no abandoned turn is replayed", async ({
  page: p,
}) => {
  const flow = await setup(p);
  await start(p);
  await burst(p);
  await expect(status(p)).toHaveText("Chatbob spricht");
  await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(p.locator(".directVoice")).toHaveCount(0);
  await expect.poll(async () => (await state(p)).ended).toBe(1);
  expect((await state(p)).stops).toBe(1);
  await p.waitForTimeout(300);
  expect((await state(p)).plays).toBe(1);
  expect(flow.leases).toBe(1);
  expect(flow.commits).toBe(1);
});

test("quota warning is visible and a revoked target never starts the microphone", async ({
  page: p,
}) => {
  const flow = await setup(p);
  await p.route("**/api/voice/realtime/plan", async (route) => {
    const response = await route.fetch(),
      json = await response.json();
    json.warnings = [{ limit: "Testkontingent", key: "minutes", until: 1 }];
    await route.fulfill({ response, json });
  });
  await start(p);
  await expect(p.locator(".directWarning")).toContainText("Testkontingent");
  await button(p, "Auflegen").click();
  await p.route("**/api/voice/realtime/plan", (route) =>
    route.fulfill({ status: 403, json: { detail: "Nur lokal" } }),
  );
  await button(p, "Echtzeitgespräch").click();
  await expect(p.getByRole("alert")).toContainText("Nur lokal");
  expect((await state(p)).asked).toBe(1);
  expect((await state(p)).active).toBe(0);
  expect(flow.leases).toBe(0);
});

test("switching voice modes closes the microphone before the next capture", async ({
  page: p,
}) => {
  const flow = await setup(p);
  await start(p);
  await p.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("bob:voice-mode", { detail: "dictate" }),
    ),
  );
  await expect(p.locator(".directVoice")).toHaveCount(0);
  await expect.poll(async () => (await state(p)).ended).toBe(1);
  expect((await state(p)).active).toBe(0);
  expect(flow.leases).toBe(0);
});

test("a late realtime permit cannot transmit a completed recording after mute", async ({
  page: p,
}) => {
  const flow = await setup(p);
  await start(p);
  await burst(p);
  await expect(status(p)).toHaveText("Chatbob spricht");
  await expect(status(p)).toHaveText("Höre zu");
  let release!: () => void,
    waited = false;
  const pending = new Promise<void>((r) => {
    release = r;
  });
  await p.route(
    "**/api/voice/realtime/plan",
    async (r) => {
      const response = await r.fetch();
      waited = true;
      await pending;
      await r.fulfill({ response });
    },
    { times: 1 },
  );
  const before = flow.packets;
  await burst(p);
  try {
    await expect.poll(() => waited).toBe(true);
    await expect(status(p)).toHaveText("Antwort folgt …");
    await button(p, "Mikrofon stumm").click();
    await expect(status(p)).toHaveText("Mikrofon stumm");
  } finally {
    release();
  }
  await p.waitForTimeout(500);
  await button(p, "Mikrofon einschalten").click();
  await expect(status(p)).toHaveText("Höre zu");
  await p.waitForTimeout(300);
  expect(flow.leases).toBe(1);
  expect(flow.commits).toBe(1);
  expect(flow.packets).toBe(before);
  await button(p, "Auflegen").click();
});

test("unavailable realtime device never silently changes to a different source", async ({
  page: p,
}) => {
  const flow = await setup(p);
  await p.evaluate(async () => {
    const d = (window as any).directTest;
    d.missing = true;
    const user = (await (await fetch("/api/boot")).json()).user;
    localStorage.setItem("bob.microphone." + user.id, "realtime-gone");
  });
  await button(p, "Echtzeitgespräch").click();
  await expect(p.getByRole("alert")).toContainText("nicht verfügbar");
  expect(await state(p)).toMatchObject({ asked: 1, active: 0 });
  await button(p, "Einmal mit Standardmikrofon starten").click();
  await expect(status(p)).toHaveText("Höre zu");
  expect(await state(p)).toMatchObject({ asked: 2, active: 1 });
  await button(p, "Auflegen").click();
  expect((await state(p)).ended).toBe(1);
  expect(flow.leases).toBe(0);
});

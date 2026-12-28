import { test, expect, type Page } from "@playwright/test";
import path from "node:path";

const checks = "http://127.0.0.1:18462/_checks/";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const status = (p: Page) => p.locator(".voiceBox [role=status]");
const message = (p: Page) => p.getByLabel("Nachricht", { exact: true });
const attachment = (p: Page, name: string) =>
  p.locator(".filetag button").filter({ hasText: name }).first();
const control = async (p: Page, key: string) =>
  (await p.request.get(checks + key)).json();
const trace = (p: Page) => control(p, "trace");

async function instruments(p: Page) {
  await p.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1" || url.port !== "18461")
      return route.abort();
    return route.continue();
  });
  await p.addInitScript(() => {
    const d = ((window as any).voiceChecks = {
      tracks: [] as MediaStreamTrack[],
      playing: [] as any[],
      asked: 0,
      paused: [] as number[],
      released: 0,
      deny: false,
      delay: false,
      started: 0,
    } as any);
    // Replace all media device entry points before any application code runs.
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        enumerateDevices: async () => [
          {
            deviceId: "fixture",
            kind: "audioinput",
            label: "Synthetische Testquelle",
          },
        ],
        async getUserMedia() {
          ++d.asked;
          if (d.deny) throw new DOMException("Test", "NotAllowedError");
          const ctx = new AudioContext(),
            sink = ctx.createMediaStreamDestination();
          const track = sink.stream.getAudioTracks()[0];
          Object.defineProperty(track, "getSettings", {
            value: () => ({ echoCancellation: true }),
          });
          const stop = track.stop.bind(track);
          track.stop = () => {
            stop();
            d.released++;
            void ctx.close();
          };
          d.tracks.push(track);
          d.mic = ctx;
          d.sink = sink;
          if (d.delay)
            await new Promise<void>((resolve) => {
              d.release = resolve;
            });
          return sink.stream;
        },
      },
    });
    // Route the actual decoded HTMLAudioElement into a virtual Web Audio sink
    // and measure PCM there. There is no connection to ctx.destination.
    const play = HTMLMediaElement.prototype.play,
      pause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.play = function () {
      const ctx = new AudioContext(),
        sink = ctx.createMediaStreamDestination();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaElementSource(this).connect(analyser).connect(sink);
      d.playing.push({ element: this, ctx, sink, analyser, peak: 0 });
      void ctx.resume();
      return play.call(this);
    };
    HTMLMediaElement.prototype.pause = function () {
      const active = !this.paused;
      pause.call(this);
      if (active && this.paused) d.paused.push(performance.now() - d.started);
    };
  });
}
async function state(p: Page) {
  return p.evaluate(() => {
    const d = (window as any).voiceChecks;
    const audio = d.playing.map((part: any) => {
      const samples = new Float32Array(part.analyser.fftSize);
      part.analyser.getFloatTimeDomainData(samples);
      let level = 0;
      for (const sample of samples) level = Math.max(level, Math.abs(sample));
      part.peak = Math.max(part.peak, level);
      return {
        time: part.element.currentTime,
        paused: part.element.paused,
        src: part.element.hasAttribute("src"),
        level,
        peak: part.peak,
      };
    });
    return {
      asked: d.asked,
      released: d.released,
      active: d.tracks.filter(
        (track: MediaStreamTrack) => track.readyState === "live",
      ).length,
      paused: d.paused as number[],
      audio: audio as {
        time: number;
        paused: boolean;
        src: boolean;
        level: number;
        peak: number;
      }[],
    };
  });
}
async function login(p: Page, name: string) {
  if (p.url() === "about:blank") await p.goto("./");
  await p.locator("input[name=email]").fill(name + "@example.test");
  await p.locator("input[name=password]").fill("Test only! local 390");
  await button(p, "Anmelden").click();
  await expect(message(p)).toBeVisible();
  await expect(p.locator(".modelChoose")).toContainText("Werkstatt");
}
async function start(p: Page) {
  await button(p, "Sprachchat").click();
  await expect(status(p)).toHaveText("Höre zu");
  await expect(p.getByRole("dialog")).toHaveCount(0);
}
async function phrase(p: Page, n = 0) {
  const source = await p.request.get(checks + n + ".wav");
  expect(source.ok()).toBeTruthy();
  await p.evaluate(
    async (encoded) => {
      const d = (window as any).voiceChecks,
        ctx = d.mic as AudioContext;
      const node = ctx.createBufferSource();
      node.buffer = await ctx.decodeAudioData(
        Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0)).buffer,
      );
      node.connect(d.sink);
      d.started = performance.now();
      node.start();
    },
    (await source.body()).toString("base64"),
  );
}
async function speaking(p: Page, i = 0) {
  await expect(status(p)).toHaveText("Spreche");
  await expect
    .poll(async () => {
      const part = (await state(p)).audio[i];
      return !!part && part.time > 0.25 && !part.paused && part.peak > 0.003;
    })
    .toBe(true);
}
async function upload(p: Page, ...names: string[]) {
  await p
    .locator('input[type="file"][multiple]')
    .first()
    .setInputFiles(
      names.map((n) => path.resolve(import.meta.dirname, "../fixtures", n)),
    );
  for (const name of names) await expect(attachment(p, name)).toBeVisible();
}
async function typed(p: Page, text: string) {
  await message(p).fill(text);
  await message(p).press("Enter");
}

test("T03 + T15 · XLSX und Beleg per OCR, echte lokale Sprachkette, Unterbrechung und Anschlussfrage", async ({
  page: p,
}, info) => {
  await instruments(p);
  await login(p, "admin");
  const sends: any[] = [],
    responses: any[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sends.push(r.postDataJSON());
  });
  p.on("response", async (r) => {
    if (r.url().endsWith("/api/send") && r.ok()) responses.push(await r.json());
  });
  const base = (await trace(p)).calls.length;
  await upload(p, "Beleg.png", "Kosten.xlsx");
  await typed(p, "Was steht im Beleg und in der Tabelle?");
  await expect(
    p.getByText("Bild ohne OCR", { exact: false }).first(),
  ).toBeVisible();
  expect((await trace(p)).calls).toHaveLength(base);
  await message(p).fill("");
  await attachment(p, "Beleg.png").click();
  await expect(p.locator(".mediaView img")).toBeVisible();
  await button(p, "Text erkennen (OCR)").click();
  await expect(p.getByRole("dialog").locator("pre")).toContainText(
    /2400\s*Euro/i,
  );
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await attachment(p, "Kosten.xlsx").click();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  await start(p);
  await phrase(p);
  await speaking(p);
  await expect(p.locator(".reply .prose")).toContainText("2400 Euro");
  const first = (await trace(p)).calls.slice(base);
  expect(first.map((c: any) => c.kind)).toEqual(["stt", "chat", "tts"]);
  expect(first[0].text).toMatch(/betrag/i);
  expect(first[1]).toMatchObject({
    model: "fixture/text-only",
    files: true,
    image: true,
    again: false,
  });
  expect(first[1].messages.at(-1).content).toContain(first[0].text);
  expect(first[2].duration).toBeGreaterThan(7);
  expect(first[2].text).toContain("3300 Euro");
  expect(sends[0]).toMatchObject({
    vision: false,
    files: [{ rev: 1 }, { rev: 1 }],
  });
  expect(sends[0].models).toHaveLength(1);
  await p.screenshot({ path: info.outputPath("ocr-workbook-speech.png") });
  await phrase(p, 1);
  await expect
    .poll(async () => (await state(p)).paused.length, { timeout: 2500 })
    .toBe(1);
  const interruption = (await state(p)).paused[0];
  expect(interruption).toBeLessThan(1500);
  await expect.poll(async () => (await state(p)).audio[0].level).toBe(0);
  await expect.poll(() => responses.length).toBe(2);
  await speaking(p, 1);
  await expect(p.locator(".reply").first()).toContainText(
    "Wiedergabe unterbrochen",
  );
  await expect(p.locator(".reply .prose").last()).toContainText(
    "Das Blatt Planung nennt insgesamt 3300 Euro.",
  );
  expect(sends[1].models).toEqual(sends[0].models);
  expect(sends[1].chat).toBe(responses[0].chat);
  expect(sends[1].parent).toBe(responses[0].answers[0]);
  expect(sends[1].files).toHaveLength(1);
  expect(sends[0].files).toContainEqual(sends[1].files[0]);
  const all = await trace(p),
    calls = all.calls.slice(base);
  expect(calls.map((c: any) => c.kind)).toEqual([
    "stt",
    "chat",
    "tts",
    "stt",
    "chat",
    "tts",
  ]);
  expect(calls[3].text).toMatch(/preis/i);
  expect(calls[4]).toMatchObject({
    model: "fixture/text-only",
    files: true,
    again: true,
  });
  expect(calls[4].messages.at(-1).content).toContain(calls[3].text);
  expect(calls[5].text).toContain("Das Blatt Planung");
  expect(all.peak).toBe(1);
  const current = await state(p);
  expect(current.audio).toHaveLength(2);
  expect(current.audio[0]).toMatchObject({
    paused: true,
    level: 0,
    src: false,
  });
  await button(p, "Auflegen").click();
  expect(await state(p)).toMatchObject({ asked: 1, active: 0, released: 1 });
  await expect.poll(async () => (await state(p)).audio[1].level).toBe(0);
  console.log(
    "Barge-in (ms)",
    Math.round(interruption),
    "PCM peaks",
    current.audio.map((a) => a.peak.toFixed(3)),
    "STT",
    calls[0].text,
    "/",
    calls[3].text,
  );
});

async function api(
  p: Page,
  path: string,
  body?: object,
  method = body ? "POST" : "GET",
) {
  return p.evaluate(
    async ({ path, method, body }) => {
      const response = await fetch("/api/" + path, {
        method,
        headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error(path + " HTTP " + response.status);
      return response.json();
    },
    { path, method, body },
  );
}
async function push(p: Page, payload?: any) {
  return p.evaluate(async (payload) => {
    const scope = new URL("./task-notifications/", document.baseURI).href;
    let registration = await navigator.serviceWorker.getRegistration(scope);
    if (!registration)
      registration = await navigator.serviceWorker.register(
        "./task-worker.js",
        { scope },
      );
    const worker =
      registration.active || registration.installing || registration.waiting;
    if (!worker) throw new Error("Missing test notification worker");
    if (worker.state !== "activated")
      await new Promise<void>((resolve, reject) => {
        worker.addEventListener("statechange", () => {
          if (worker.state === "activated") resolve();
          if (worker.state === "redundant")
            reject(new Error("Worker not activated"));
        });
      });
    const port = new MessageChannel();
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Worker response timed out")),
        5000,
      );
      port.port1.onmessage = (event) => {
        clearTimeout(timer);
        port.port1.close();
        resolve(event.data);
      };
      worker.postMessage({ type: "checks", payload }, [port.port2]);
    });
  }, payload);
}
async function notifications(p: Page) {
  const subscription = await control(p, "subscription");
  const challenge = await api(p, "task-channels/challenge", {
    kind: "push",
    consent: true,
    revision: 1,
    subscription,
  });
  const [proof] = await control(p, "push");
  expect(proof.purpose).toBe("verify");
  expect(await push(p, proof)).toEqual({
    active: 1,
    closed: 0,
    others: 2,
    count: 3,
  });
  const channel = (await api(p, "task-channels")).items[0];
  expect(channel.id).toBe(challenge.id);
  expect(channel.verified).toBeTruthy();
  const schedule = {
    channel: "push",
    destination: channel.id,
    repeat: "daily",
    zone: "UTC",
    start: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
  };
  const draft = { title: "Nur A · Erinnerung zur Rechnung", schedule };
  const { preview } = await api(p, "tasks/preview", draft);
  const task = await api(p, "tasks/new", { ...draft, preview }, "PUT");
  async function trigger(at: number, n: number) {
    const fired = await p.request.post(checks + "tick", {
      data: { at: at + 1 },
    });
    expect(fired.ok()).toBeTruthy();
    await expect
      .poll(async () => (await control(p, "push")).length)
      .toBe(n + 1);
    const notice = (await control(p, "push"))[n];
    expect(Object.keys(notice).sort()).toEqual(["id", "proof", "purpose"]);
    expect(notice.purpose).toBe("notify");
    return notice;
  }
  expect(await push(p, await trigger(task.next, 1))).toEqual({
    active: 2,
    closed: 0,
    others: 2,
    count: 4,
  });
  const updated = (await api(p, "tasks"))[0];
  expect(updated.runs[0].delivery.state).toBe("delivered");
  const inFlight = await trigger(updated.next, 2);
  const delayed = await trigger((await api(p, "tasks"))[0].next, 3);
  return { inFlight, delayed };
}
async function signOut(p: Page) {
  await p.locator(".sidebar .profile").click();
  await p.getByRole("menuitem", { name: "Abmelden" }).click();
  await p.locator("input[name=email]").waitFor();
}
async function draft(p: Page, text: string) {
  const saved = p.waitForResponse(
    (r) =>
      r.url().includes("drafts/home:new:base") &&
      r.request().method() === "PUT" &&
      r.request().postData()?.includes(text) === true,
    { timeout: 3500 },
  );
  await message(p).fill(text);
  expect((await saved).ok()).toBeTruthy();
}
test("T06 · A → B → A mit Entwürfen, Chat, Vorschau, Aufzeichnung, aktiver Sprachausgabe und Push", async ({
  page: p,
}) => {
  await instruments(p);
  await login(p, "Lena");
  const { inFlight, delayed } = await notifications(p);
  const history = p.waitForResponse(
    (r) => r.url().endsWith("/api/send") && r.ok(),
  );
  await typed(p, "Privater Verlauf von Lena mit 2+3");
  const { chat } = await (await history).json();
  await expect(p.locator(".reply .prose")).toHaveText("5");
  await button(p, "Neuer Chat").click();
  await draft(p, "Lenas gespeicherter Entwurf");
  await button(p, "Temporärer Chat").click();
  await expect(message(p)).toHaveValue("");
  await upload(p, "Kosten.xlsx");
  const opened = p.waitForResponse(
    (r) =>
      r.url().includes("/api/files/") && r.url().includes("/view") && r.ok(),
    { timeout: 6500 },
  );
  await attachment(p, "Kosten.xlsx").click();
  const preview = (await opened).url();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  await start(p);
  await phrase(p);
  await speaking(p);
  expect((await state(p)).active).toBe(1);
  expect(await push(p, { step: "defer", notice: inFlight })).toEqual({
    active: 2,
    closed: 0,
    others: 2,
    count: 4,
  });
  const calls = (await trace(p)).calls.length;
  let beforeLogout: Awaited<ReturnType<typeof state>> | undefined;
  await p.route(
    "**/api/logout",
    async (r) => {
      beforeLogout = await state(p);
      await r.continue();
    },
    { times: 1 },
  );
  await signOut(p);
  expect(beforeLogout).toMatchObject({
    asked: 1,
    active: 0,
    released: 1,
    audio: [{ paused: true, src: false }],
  });
  expect(beforeLogout!.paused).toHaveLength(1);
  await expect
    .poll(() => push(p))
    .toEqual({ active: 0, closed: 2, others: 2, count: 4 });
  await login(p, "Max");
  const clean = { active: 0, closed: 3, others: 2, count: 5 };
  expect(await push(p, { step: "release" })).toEqual(clean);
  await expect(message(p)).toHaveValue("");
  await expect(
    p.locator(".voiceBox, .question, .reply, .docHead, [data-cell]"),
  ).toHaveCount(0);
  await expect(p.locator("body")).not.toContainText(
    /Lena|Kosten.xlsx|Rechnung/,
  );
  expect((await api(p, "task-channels")).items).toEqual([]);
  expect(await api(p, "notifications")).toEqual([]);
  expect(await api(p, "tasks")).toEqual([]);
  expect(await api(p, "drafts/home:new:base")).toEqual({});
  for (const url of [preview, "/api/chats/" + chat]) {
    const code = await p.evaluate(
      async (url) =>
        (await fetch(url, { headers: { "X-Chatbob": "1" } })).status,
      url,
    );
    expect([403, 404]).toContain(code);
  }
  expect(await push(p, delayed)).toEqual(clean);
  expect(await state(p)).toMatchObject({ asked: 0, active: 0, audio: [] });
  expect(
    await p.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.startsWith("chatbob.")),
    ),
  ).toEqual([]);
  await draft(p, "Max speichert eine eigene Notiz");
  await signOut(p);
  await login(p, "Lena");
  await expect(message(p)).toHaveValue("Lenas gespeicherter Entwurf");
  expect((await api(p, "task-channels")).items).toEqual([]);
  expect((await api(p, "notifications")).length).toBeGreaterThan(0);
  expect(JSON.stringify(await api(p, "chats/" + chat))).toContain(
    "Privater Verlauf von Lena",
  );
  await expect(p.locator(".voiceBox, .docHead, [data-cell]")).toHaveCount(0);
  expect(await state(p)).toMatchObject({ asked: 0, active: 0, audio: [] });
  expect(await push(p, delayed)).toEqual(clean);
  expect((await trace(p)).calls).toHaveLength(calls);
});

test("T16 · Ablehnung, späte Berechtigung und Ausfall der Sprachdienste mit Textfortsetzung", async ({
  page: p,
}) => {
  await instruments(p);
  await login(p, "Jana");
  const base = (await trace(p)).calls.length;
  const sends: any[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) sends.push(r.postDataJSON());
  });
  await p.evaluate(() => {
    (window as any).voiceChecks.deny = true;
  });
  await button(p, "Sprachchat").click();
  await expect(status(p)).toHaveText("Verbindung verloren");
  await expect(p.locator(".voiceBox")).toContainText("Website-Einstellungen");
  await expect(message(p)).toBeEditable();
  expect(await state(p)).toMatchObject({ asked: 1, active: 0, audio: [] });
  await p.evaluate(() => {
    const d = (window as any).voiceChecks;
    d.deny = false;
    d.delay = true;
  });
  await button(p, "Sprachchat").click();
  await expect.poll(async () => (await state(p)).active).toBe(1);
  await button(p, "Auflegen").click();
  await p.evaluate(() => {
    const d = (window as any).voiceChecks;
    d.delay = false;
    d.release();
  });
  await expect.poll(async () => (await state(p)).released).toBe(1);
  await expect(p.locator(".voiceBox")).toHaveCount(0);
  expect(await state(p)).toMatchObject({ asked: 2, active: 0, audio: [] });
  await p.route(
    "**/api/voice/stt",
    (r) =>
      r.fulfill({
        status: 503,
        json: { detail: "Sprachdienst nicht erreichbar" },
      }),
    { times: 1 },
  );
  await start(p);
  await phrase(p);
  await expect(p.locator(".voiceBox")).toContainText(
    "Sprachdienst nicht erreichbar",
  );
  await expect(p.locator(".voiceBox")).toContainText("weiterschreiben");
  expect(await state(p)).toMatchObject({
    asked: 3,
    active: 0,
    released: 2,
    audio: [],
  });
  expect((await trace(p)).calls).toHaveLength(base);
  expect(sends).toHaveLength(0);
  await typed(p, "Was ist 2+3?");
  await expect(p.locator(".reply .prose")).toHaveText("5");
  expect(await state(p)).toMatchObject({ asked: 3, active: 0, audio: [] });
  await p.route(
    "**/api/voice/tts",
    (r) =>
      r.fulfill({ status: 503, json: { detail: "Ausgabe nicht erreichbar" } }),
    { times: 1 },
  );
  await start(p);
  await phrase(p);
  await expect(p.locator(".voiceBox")).toContainText("Sprachausgabe pausiert");
  await expect(p.locator(".reply .prose").last()).toContainText(
    "synthetische Antwort",
  );
  await button(p, "Auflegen").click();
  await typed(p, "Was ist erneut 2+3?");
  await expect(p.locator(".reply .prose")).toHaveCount(3);
  await expect(p.locator(".reply .prose").last()).toHaveText("5");
  expect(await state(p)).toMatchObject({
    asked: 4,
    active: 0,
    released: 3,
    audio: [],
  });
  expect(sends).toHaveLength(3);
  expect(sends.map((s) => s.models[0])).toEqual(
    Array(3).fill(sends[0].models[0]),
  );
  const all = await trace(p);
  expect(all.peak).toBe(1);
  expect(all.calls.slice(base).map((c: any) => c.kind)).toEqual([
    "chat",
    "stt",
    "chat",
    "chat",
  ]);
});

import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { writeFileSync } from "node:fs";
import { addChatFiles, attachment, attachedInChat } from "../chatAttachment";

const checks = "http://127.0.0.1:18462/_checks/";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const status = (p: Page) => p.locator(".voiceBox [role=status]");
const message = (p: Page) => p.getByLabel("Nachricht", { exact: true });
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
      rows: [] as any[],
      released: 0,
      deny: false,
      delay: false,
      started: 0,
    } as any);
    const Native = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Native {
      constructor(
        ctx: BaseAudioContext,
        name: string,
        options?: AudioWorkletNodeOptions,
      ) {
        super(ctx, name, options);
        if (name === "chatbob-capture") {
          this.port.addEventListener("message", (event) => {
            const row = d.pending;
            if (!row || row.blockAt !== undefined) return;
            if (
              (event.data as Float32Array).some(
                (value) => Math.abs(value) >= 0.001,
              )
            ) {
              row.blockAt = performance.now();
            }
          });
        }
      }
    };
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
          await ctx.audioWorklet.addModule("/checks-meter.js");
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
      load = HTMLMediaElement.prototype.load,
      pause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.play = function () {
      const current = d.playing.find((part: any) => part.element === this);
      if (current) {
        current.resumed++;
        return play.call(this);
      }
      const ctx = new AudioContext(),
        sink = ctx.createMediaStreamDestination();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaElementSource(this).connect(analyser).connect(sink);
      const part: any = {
        element: this,
        ctx,
        sink,
        analyser,
        peak: 0,
        resumed: 0,
      };
      d.playing.push(part);
      void ctx.resume();
      return ctx.audioWorklet.addModule("/checks-meter.js").then(() => {
        const probe = new AudioWorkletNode(ctx, "voice-latency-probe", {
          processorOptions: { input: false },
        });
        analyser.connect(probe).connect(sink);
        part.probe = probe;
        probe.port.onmessage = (event) => {
          const row = part.row;
          if (!row) return;
          const at =
            performance.now() + 1000 * (event.data.at - ctx.currentTime);
          row.zeroAt = Math.max(row.pausedAt, at);
        };
        return play.call(this);
      });
    };
    HTMLMediaElement.prototype.pause = function () {
      const active = !this.paused;
      pause.call(this);
      if (active && this.paused) {
        const now = performance.now();
        d.paused.push(now - d.started);
        const part = d.playing.find((part: any) => part.element === this);
        if (part && d.pending) {
          part.row = d.pending;
          part.row.pausedAt = now;
          part.probe?.port.postMessage("stop");
        }
      }
    };
    HTMLMediaElement.prototype.load = function () {
      const part = d.playing.find((part: any) => part.element === this);
      if (part?.row && !this.hasAttribute("src"))
        part.row.discardedAt = performance.now();
      return load.call(this);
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
async function start(p: Page, layout: "focus" | "compact" = "focus") {
  await button(p, "Sprachchat").click();
  await expect(status(p)).toHaveText("Höre zu");
  if (layout === "focus")
    await expect(p.locator(".voiceDialog .focusVoice")).toBeVisible();
  else await expect(p.getByRole("dialog")).toHaveCount(0);
}
async function phrase(p: Page, n = 0, cycle = 0, seconds?: number) {
  const source = await p.request.get(checks + n + ".wav");
  expect(source.ok()).toBeTruthy();
  await p.evaluate(
    async ({ encoded, cycle, seconds }) => {
      const d = (window as any).voiceChecks,
        ctx = d.mic as AudioContext;
      const node = ctx.createBufferSource();
      node.buffer = await ctx.decodeAudioData(
        Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0)).buffer,
      );
      const gain = ctx.createGain();
      gain.gain.value = cycle ? [0.85, 0.9, 1, 1.05][cycle % 4] : 1;
      node.connect(gain).connect(d.sink);
      const probe = new AudioWorkletNode(ctx, "voice-latency-probe", {
        processorOptions: { input: true },
      });
      gain.connect(probe).connect(d.sink);
      const lead = (cycle * 7) % 20;
      const row: any = { lead, gain: gain.gain.value, rate: ctx.sampleRate };
      const start = node.buffer
        .getChannelData(0)
        .findIndex((value) => Math.abs(value * gain.gain.value) >= 0.001);
      row.leadIn = (start * 1000) / node.buffer.sampleRate;
      probe.port.onmessage = (event) => {
        row.sourceAt ??=
          performance.now() + 1000 * (event.data.at - ctx.currentTime);
      };
      d.pending = row;
      d.rows.push(row);
      d.started = performance.now();
      row.started = d.started;
      node.start(
        ctx.currentTime + lead / 1000,
        0,
        seconds ?? node.buffer.duration,
      );
    },
    { encoded: (await source.body()).toString("base64"), cycle, seconds },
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
  await addChatFiles(
    p,
    names.map((n) => path.resolve(import.meta.dirname, "../fixtures", n)),
  );
  for (const name of names) await attachedInChat(p, name);
}
async function typed(p: Page, text: string) {
  await message(p).fill(text);
  await message(p).press("Enter");
}

test("T03 + T15 · XLSX und Beleg per OCR, echte lokale Sprachkette, Unterbrechung und Anschlussfrage", async ({
  page: p,
}, info) => {
  const cycles = Number(process.env.CHATBOB_VOICE_SERIES || 1);
  const variety = process.env.VOICE_CHECKS_VARIETY === "1";
  expect(Number.isInteger(cycles) && cycles >= 1 && cycles <= 50).toBe(true);
  test.setTimeout(120000 + cycles * 20000);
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
  await start(p, "compact");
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
  const interrupted = p.locator(".playbackNotes").first();
  await interrupted.locator("summary").click();
  await expect(interrupted.locator("strong")).toHaveText([
    "Abgespielt",
    "Nur als Text erzeugt",
  ]);
  await expect(interrupted.locator("p").first()).toContainText("Zu");
  await expect(interrupted.locator("p").last()).toContainText("3300 Euro");
  await interrupted.locator("summary").click();
  await expect(p.locator(".reply .prose").last()).toContainText(
    "Das Blatt Planung nennt insgesamt 3300 Euro",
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
  for (let i = 2; i <= cycles; i++) {
    await phrase(p, variety ? 2 + ((i - 2) % 10) : 1, i - 1);
    await expect
      .poll(async () => (await state(p)).paused.length, { timeout: 2500 })
      .toBe(i);
    await expect.poll(() => responses.length).toBe(i + 1);
    await speaking(p, i);
    expect(sends[i].parent).toBe(responses[i - 1].answers[0]);
    expect(sends[i].chat).toBe(responses[0].chat);
    expect(sends[i].files).toEqual(sends[1].files);
    expect(sends[i].models).toEqual(sends[0].models);
    const prior = (await state(p)).audio.slice(0, i);
    expect(prior.every((a) => a.paused && !a.src && a.level === 0)).toBe(true);
    if (i % 5 === 0) console.log("T15", i, "/", cycles);
  }
  const total = await trace(p);
  expect(total.peak).toBe(1);
  const sequence = total.calls.slice(base);
  expect(sequence.map((c: any) => c.kind)).toEqual(
    Array(cycles + 1)
      .fill(["stt", "chat", "tts"])
      .flat(),
  );
  expect(
    sequence
      .filter((c: any) => c.kind === "chat")
      .every((c: any) => c.files && c.model === "fixture/text-only"),
  ).toBe(true);
  expect(
    sequence
      .filter((c: any) => c.kind === "tts")
      .every((c: any) => c.duration > 7),
  ).toBe(true);
  const measurements = await p.evaluate(() => {
    const d = (window as any).voiceChecks;
    return d.rows.slice(1).map((row: any, i: number) => ({
      rate: row.rate,
      phase: row.lead,
      gain: Math.round(row.gain * 100) / 100,
      decodedLeadIn: row.leadIn,
      resumed: d.playing[i].resumed,
      // The playhead advances in rendering quanta. Against performance.now()
      // this offset may have either sign for a clip starting in the first block.
      clockDelta: row.sourceAt - row.started - row.lead - row.leadIn,
      toFirstFrame: row.blockAt - row.sourceAt,
      frameToPause: row.pausedAt - row.blockAt,
      signalToPause: row.pausedAt - row.sourceAt,
      pauseToSilence: row.zeroAt - row.pausedAt,
      signalToSilence: row.zeroAt - row.sourceAt,
      signalToDiscard: row.discardedAt - row.sourceAt,
      startToPause: row.pausedAt - row.started,
    }));
  });
  expect(measurements.length).toBe(cycles);
  expect(
    measurements.every(
      (m: any) => Object.values(m).every(Number.isFinite) && m.resumed === 0,
    ),
  ).toBe(true);
  expect(
    measurements.every(
      (m: any) =>
        m.decodedLeadIn >= 0 &&
        m.toFirstFrame >= 0 &&
        m.signalToSilence >= m.signalToPause &&
        m.signalToPause > 0,
    ),
  ).toBe(true);
  const distribution = (series: number[]) => {
    expect(series.every(Number.isFinite)).toBe(true);
    const values = [...series].sort((a, b) => a - b);
    const n = values.length;
    const percentile = (q: number) =>
      Math.round(values[Math.ceil(n * q) - 1] * 10) / 10;
    return {
      n,
      median:
        Math.round(
          5 * (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]),
        ) / 10,
      p95: percentile(0.95),
      max: percentile(1),
    };
  };
  const summary = Object.fromEntries(
    [
      "decodedLeadIn",
      "clockDelta",
      "toFirstFrame",
      "frameToPause",
      "signalToPause",
      "pauseToSilence",
      "signalToSilence",
      "signalToDiscard",
      "startToPause",
    ].map((key) => [key, distribution(measurements.map((m: any) => m[key]))]),
  );
  const coldMs = Object.fromEntries(
    ["stt", "tts"].map((kind) => [
      kind,
      distribution(
        sequence.filter((c: any) => c.kind === kind).map((c: any) => c.coldMs),
      ),
    ]),
  );
  console.log("Timing", JSON.stringify(summary));
  console.log("Local cold starts included (ms)", JSON.stringify(coldMs));
  const profile =
    process.env.VOICE_CHECKS_SENSITIVE === "1" ? "sensitive" : "default";
  writeFileSync(
    info.outputPath("latency.json"),
    JSON.stringify(
      { profile, cycles, variety, summary, coldMs, measurements },
      null,
      2,
    ),
  );
  if (cycles >= 20) expect(summary.signalToSilence.p95).toBeLessThan(300);
  await button(p, "Auflegen").click();
  expect(await state(p)).toMatchObject({ asked: 1, active: 0, released: 1 });
  await expect.poll(async () => (await state(p)).audio[cycles].level).toBe(0);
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
  await start(p, "compact");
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
  await expect(button(p, "Lautsprecher")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await phrase(p, 1);
  await expect(p.locator(".reply .prose")).toHaveCount(3);
  await expect(p.locator(".reply .prose").last()).toContainText(
    "synthetische Antwort",
  );
  expect(sends[2].chat).toBe(sends[1].chat);
  expect((await state(p)).audio).toHaveLength(0);
  await button(p, "Auflegen").click();
  await typed(p, "Was ist erneut 2+3?");
  await expect(p.locator(".reply .prose")).toHaveCount(4);
  await expect(p.locator(".reply .prose").last()).toHaveText("5");
  expect(await state(p)).toMatchObject({
    asked: 4,
    active: 0,
    released: 3,
    audio: [],
  });
  expect(sends).toHaveLength(4);
  expect(sends.map((s) => s.models[0])).toEqual(
    Array(4).fill(sends[0].models[0]),
  );
  const all = await trace(p);
  expect(all.peak).toBe(1);
  expect(all.calls.slice(base).map((c: any) => c.kind)).toEqual([
    "chat",
    "stt",
    "chat",
    "stt",
    "chat",
    "chat",
  ]);
});

test("§09 · Teiltranskript, korrigiertes Diktat und lokale Sprachbefehle ohne Freigabe", async ({
  page: p,
}) => {
  await instruments(p);
  await login(p, "Leo");
  const base = (await trace(p)).calls.length;
  const posts: string[] = [];
  p.on("request", (r) => {
    if (
      r.method() === "POST" &&
      /\/(send|plan|files\/new|voice\/tts)$/.test(r.url())
    )
      posts.push(r.url());
  });
  const segments = [
    "Vorläufige Zahl zwölf",
    "Korrigierte Zahl dreizehn",
    "Öffne die Datei Kosten.",
    "Öffne einen Entwurf namens Prüfliste.",
  ];
  await p.route("**/api/voice/stt", (r) =>
    r.fulfill({ json: { text: segments.shift() } }),
  );
  await message(p).fill("Notiz");
  await button(p, "Diktieren").click();
  await expect(status(p)).toHaveText("Höre zu");
  await p.evaluate(() => {
    const d = (window as any).voiceChecks,
      ctx = d.mic as AudioContext;
    const node = ctx.createOscillator(),
      gain = ctx.createGain();
    gain.gain.value = 0.18;
    node.connect(gain).connect(d.sink);
    node.start();
    node.stop(ctx.currentTime + 4.4);
  });
  await expect(p.locator(".voiceCaption")).toContainText(
    "Vorläufige Zahl zwölf",
  );
  await expect(message(p)).toHaveValue("Notiz");
  await expect(message(p)).toHaveValue("Notiz Korrigierte Zahl dreizehn");
  expect((await state(p)).active).toBe(0);
  await message(p).fill("");
  await upload(p, "Kosten.xlsx");
  await attachment(p, "Kosten.xlsx").click();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  await button(p, "Datei schließen").click();
  await expect(p.locator('[data-cell="D5"]')).toHaveCount(0);
  await start(p, "compact");
  await phrase(p);
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  expect((await state(p)).active).toBe(0);
  await start(p, "compact");
  await message(p).fill("Eigene Notiz");
  await phrase(p);
  await expect(p.getByLabel("Dateiname", { exact: true })).toHaveValue(
    "Prüfliste",
  );
  expect((await state(p)).active).toBe(0);
  await p.keyboard.press("Escape");
  await expect(message(p)).toHaveValue("Eigene Notiz");
  expect(segments).toEqual([]);
  expect(posts).toEqual([]);
  expect((await trace(p)).calls).toHaveLength(base);
});

async function noiseAndEcho(p: Page) {
  await p.evaluate(async () => {
    const d = (window as any).voiceChecks,
      ctx = d.mic as AudioContext;
    // Feed back a quiet copy of the actual synthesized output to the virtual
    // microphone at -26 dB, alongside repeatable noise, clicks and a tone.
    const echo = ctx.createMediaStreamSource(d.playing[0].sink.stream);
    const attenuation = ctx.createGain();
    attenuation.gain.value = 0.05;
    echo.connect(attenuation).connect(d.sink);
    const node = ctx.createBufferSource();
    const samples = ctx.createBuffer(
      1,
      Math.round(ctx.sampleRate * 1.6),
      ctx.sampleRate,
    );
    const wave = samples.getChannelData(0);
    let seed = 127;
    for (let i = 0; i < wave.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const t = i / ctx.sampleRate;
      if (t < 0.001) wave[i] = 0.9;
      if (t > 0.18 && t < 0.275) wave[i] = (seed / 2147483648 - 1) * 0.35;
      if (t > 0.45 && t < 0.54) wave[i] = 0.3 * Math.sin(2 * Math.PI * 960 * t);
      if (t > 0.75 && t < 1.26)
        wave[i] = 0.017 * Math.sin(2 * Math.PI * 92 * t);
    }
    node.buffer = samples;
    node.connect(d.sink);
    await new Promise<void>((resolve) => {
      node.onended = () => resolve();
      node.start();
    });
    echo.disconnect();
    attenuation.disconnect();
  });
}

test("T15 · Störgeräusche und leises Restecho lassen die Ausgabe laufen, eine kurze Silbe bleibt lokal", async ({
  page: p,
}) => {
  await instruments(p);
  await login(p, "Mira");
  const base = (await trace(p)).calls.length;
  const posts: string[] = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && /\/(voice\/stt|send|heard)$/.test(r.url()))
      posts.push(r.url().split("/").at(-1)!);
  });
  await start(p);
  await phrase(p);
  await speaking(p);
  await noiseAndEcho(p);
  const ongoing = await state(p);
  expect(ongoing.paused).toHaveLength(0);
  expect(ongoing.audio[0].paused).toBe(false);
  // A 160 ms extract of the first syllable has enough voiced energy for
  // a local hold. It never satisfies the normal recording threshold.
  await phrase(p, 1, 0, 0.16);
  await expect
    .poll(async () => (await state(p)).paused.length, { timeout: 1600 })
    .toBe(1);
  await expect
    .poll(
      async () =>
        p.evaluate(() => (window as any).voiceChecks.playing[0].resumed),
      { timeout: 2500 },
    )
    .toBe(1);
  await expect
    .poll(async () => (await state(p)).audio[0].time)
    .toBeGreaterThan(ongoing.audio[0].time + 0.8);
  expect((await state(p)).audio).toHaveLength(1);
  expect(posts).toEqual(["stt", "send"]);
  expect((await trace(p)).calls.slice(base).map((c: any) => c.kind)).toEqual([
    "stt",
    "chat",
    "tts",
  ]);
  await button(p, "Auflegen").click();
});

for (const action of ["Auflegen", "Pause"])
  test(`T15 · ${action} während einer lokalen Pause verhindert eine späte automatische Wiedergabe`, async ({
    page: p,
  }) => {
    await instruments(p);
    await login(p, "Mira");
    await start(p);
    await phrase(p);
    await speaking(p);
    const base = (await trace(p)).calls.length;
    await phrase(p, 1, 0, 0.16);
    await p.waitForFunction(
      () => (window as any).voiceChecks.paused.length > 0,
      undefined,
      { timeout: 1500 },
    );
    await button(p, action).click();
    const stopped = action === "Auflegen";
    if (stopped) await expect(p.locator(".voiceBox")).toHaveCount(0);
    else await expect(button(p, "Fortsetzen")).toBeVisible();
    // Observe beyond the provisional timeout.
    await p.waitForFunction(() => {
      const d = (window as any).voiceChecks;
      return performance.now() - d.started >= 1100;
    });
    expect(
      await p.evaluate(() => (window as any).voiceChecks.playing[0].resumed),
    ).toBe(0);
    expect(await state(p)).toMatchObject({
      active: stopped ? 0 : 1,
      released: stopped ? 1 : 0,
      audio: [{ paused: true, src: !stopped, level: 0 }],
    });
    if (!stopped) {
      const time = (await state(p)).audio[0].time;
      await button(p, "Fortsetzen").click();
      await expect
        .poll(async () => (await state(p)).audio[0].time)
        .toBeGreaterThan(time + 0.1);
      await button(p, "Auflegen").click();
    }
    expect((await trace(p)).calls).toHaveLength(base);
  });

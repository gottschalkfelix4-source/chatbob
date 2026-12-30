// Opt-in real local model check. Only use the separate empty lab from LOKALES-MODELL.md.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { beginPair } from "./preview_peer.mjs";

const origin = "http://localhost:18190";
const url = origin + "/vorschau/";
const key = "qwen3:4b-instruct-2507-q4_K_M";
const whisper = process.argv.includes("--whisper");
const windowsSample = process.argv.includes("--windows-speech");
const reference = process.argv.includes("--reference");
const full = reference || process.argv.includes("--full");
const pair = process.argv.includes("--pair");
let peer;
const speech = process.argv.includes("--speech") || windowsSample || whisper;
const voice = process.env.TEST_WINDOWS_SPEAKER || "Microsoft Hedda Desktop";
const engine = whisper ? "whisper-small" : "vosk-small";
const speechURL = whisper ? "http://whisper:8189/v1" : "http://voice:8189/v1";
const output = resolve(
  import.meta.dirname,
  "../.local/model-" +
    (whisper ? "whisper" : speech ? "speech" : "proof") +
    (windowsSample ? "-windows" : ""),
);
const code = readFileSync(0, "utf8").trim();
assert(
  code.length >= 12 && !/\s/.test(code),
  "Provide the test instance setup code on stdin.",
);
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ args: ["--mute-audio"] });
const page = await browser.newPage({
  locale: "de-DE",
  timezoneId: "Europe/Berlin",
  viewport: { width: 1440, height: 900 },
  serviceWorkers: "block",
  permissions: [],
});
const button = (name) => page.getByRole("button", { name, exact: true });
const errors = [];
const sends = [];
const read = async (path) => {
  const reply = await page.request.get(url + "api/" + path, {
    headers: { "X-Chatbob": "1" },
  });
  assert(reply.ok(), path + " " + reply.status());
  return reply.json();
};
async function capture(name) {
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    .toBe(true);
  await page.screenshot({
    path: resolve(output, name + ".png"),
    animations: "disabled",
  });
}
const samples = [];
async function setupSpeech() {
  await button(
    whisper ? "Lokale Sprache mit Whisper" : "Lokale Sprache",
  ).click();
  const wizard = page.getByRole("dialog");
  await expect(wizard).toContainText(engine);
  await expect(wizard).toContainText(speechURL);
  await expect(button("Speichern und prüfen")).toBeDisabled();
  if (whisper) {
    await page.setViewportSize({ width: 360, height: 800 });
    await capture("whisper-360");
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page
    .getByLabel("Dieses Ziel und die aufgelösten Adressen freigeben")
    .check();
  const ready = page.waitForResponse((r) => r.url().endsWith("/probe"));
  await button("Speichern und prüfen").click();
  const result = await (await ready).json();
  assert.equal(result.ok, true);
  assert.deepEqual(result.assigned, { stt: engine, tts: "espeak-ng" });
  const { services } = await read("catalog");
  assert.equal(services.tts.target, speechURL);
  assert.equal(services.stt.target, speechURL);
  assert.equal(services.stt.model, engine);
  assert.equal(services.tts.external, false);
  assert.equal(services.stt.external, false);
  if (whisper) {
    await button("Sprachdienste prüfen").click();
    const probe = page.getByRole("dialog", { name: "Sprachdienste prüfen" });
    await expect(probe).toContainText("Whisper");
    await expect(probe).toContainText(speechURL);
    await button("Hörprobe und Erkennung starten").click();
    await expect(probe).toContainText("Alle Wörter stimmen überein.", {
      timeout: 30000,
    });
    await capture("whisper-check");
    await probe.getByRole("button", { name: "Schließen" }).click();
    await button("Lokale Sprache").click();
    await expect(wizard).toContainText("Bestehende Zuordnung bleibt erhalten");
    await wizard
      .getByLabel("Dieses Ziel und die aufgelösten Adressen freigeben")
      .check();
    const second = page.waitForResponse((r) => r.url().endsWith("/probe"));
    await button("Speichern und prüfen").click();
    assert.deepEqual((await (await second).json()).assigned, {});
    assert.deepEqual((await read("catalog")).services, services);
  }
  const updated = await page.request.patch(url + "api/profile", {
    headers: { "X-Chatbob": "1" },
    data: {
      voiceReview: true,
      // SAPI places about 900 ms of silence between two sentences.
      ...(windowsSample ? { silence: 1200 } : {}),
      ...(whisper || windowsSample ? { speechLang: "de" } : {}),
    },
  });
  assert(updated.ok());
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        enumerateDevices: async () => [
          {
            deviceId: "synthetic",
            kind: "audioinput",
            label: "Virtuelle Tonquelle",
          },
        ],
        async getUserMedia() {
          const ctx = new AudioContext();
          const sink = ctx.createMediaStreamDestination();
          const track = sink.stream.getAudioTracks()[0];
          const stop = track.stop.bind(track);
          Object.defineProperty(track, "getSettings", {
            value: () => ({ echoCancellation: true }),
          });
          track.stop = () => {
            stop();
            void ctx.close();
          };
          window.sampleInput = { ctx, sink, track };
          return sink.stream;
        },
      },
    });
  });
}
async function dictate(text, start) {
  await button(start ? "Sprachchat" : "Weiter zuhören").click();
  await page
    .locator('.voiceBox .voiceOrb[data-state="listen"]:visible')
    .last()
    .waitFor();
  const received = page.waitForResponse((r) => r.url().endsWith("/voice/stt"), {
    timeout: 60000,
  });
  const wav = windowsSample
    ? execFileSync(
        "pwsh.exe",
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-File",
          resolve(import.meta.dirname, "voice/windows_sample.ps1"),
          "-Voice",
          voice,
        ],
        { input: text, encoding: "utf8", windowsHide: true },
      ).trim()
    : "";
  await page.evaluate(
    async ({ text, wav }) => {
      const { ctx, sink } = window.sampleInput;
      if (wav) {
        const source = ctx.createBufferSource();
        const audio = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
        source.buffer = await ctx.decodeAudioData(audio.buffer);
        source.connect(sink);
        source.start();
        return;
      }
      const { services } = await (await fetch("./api/catalog")).json();
      const sv = services.tts;
      const reply = await fetch("./api/voice/tts", {
        method: "POST",
        headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
        body: JSON.stringify({
          connection: sv.connection,
          connectionRev: sv.rev,
          model: sv.model,
          voice: "de",
          text,
          consent: true,
          local: true,
        }),
      });
      if (!reply.ok) throw Error("TTS " + reply.status);
      const source = ctx.createBufferSource();
      source.buffer = await ctx.decodeAudioData(await reply.arrayBuffer());
      source.connect(sink);
      source.start();
    },
    { text, wav },
  );
  assert((await received).ok());
  const draft = page.getByRole("textbox", { name: "Erkannten Text prüfen" });
  await expect(draft).not.toHaveValue("");
  const heard = await draft.inputValue();
  assert.equal(sends.length, samples.length);
  assert(
    await page.evaluate(
      () =>
        !window.sampleInput.track.enabled ||
        window.sampleInput.track.readyState === "ended",
    ),
  );
  samples.push({ heard, corrected: !windowsSample && heard !== text });
  await capture("recognition-" + samples.length);
  if (windowsSample) {
    // Keep the recognizer's own output all the way through to the model.
    // Bail out if a principal term or amount is missing.
    console.log("Unedited " + engine, heard);
    assert.match(
      heard,
      text.startsWith("Erhöhe")
        ? /erhöh\p{L}*.*speicher\s*preis.*(?:zehn|10)\s*(?:prozent|%).*formeln.*stehen/iu
        : reference
          ? /warum.*(?:sechzig|60)\s*(?:euro|€).*mehr/iu
          : /warum.*(?:sechzig|60)\s*(?:euro|€).*menge.*einzel\s*preis.*speicher/iu,
    );
  } else if (heard !== text) await draft.fill(text);
  await expect(page.locator(".transcriptReview")).toContainText("Planung!C3");
  if (text.startsWith("Erhöhe")) {
    await expect(page.locator(".transcriptTarget")).toContainText("Planung!C3");
  }
  await capture("verified-" + samples.length);
  return windowsSample ? heard : text;
}
async function send(text, say = false) {
  const box = page.getByLabel("Nachricht", { exact: true });
  if (say) text = await dictate(text, !sends.length);
  else await box.fill(text);
  const started = page.waitForResponse(
    (r) => r.url().endsWith("/api/send") && r.request().method() === "POST",
  );
  if (say) await button("Text bestätigen").click();
  else await box.press("Enter");
  const reply = await started.catch(async (error) => {
    // At this point the empty lab has a synthetic account and no credentials
    // on screen. Preserve the visible state, including any validation dialog.
    await capture("model-send-error");
    const dialogs = await page
      .locator('[role="dialog"]:visible, [role="alert"]:visible')
      .allInnerTexts();
    console.error(
      "Send interrupted",
      dialogs.map((text) => text.slice(0, 240)),
    );
    throw error;
  });
  assert.equal(reply.request().postDataJSON().text, text);
  assert(reply.ok(), "Send returned " + reply.status());
  const { chat, answers } = await reply.json();
  assert.equal(answers.length, 1);
  let answer;
  await expect
    .poll(
      async () => {
        answer = (await read("chats/" + chat)).messages.find(
          (m) => m.id === answers[0],
        );
        return !["waiting", "running"].includes(answer?.state);
      },
      { timeout: 620000, intervals: [300, 600, 1000, 1500] },
    )
    .toBe(true);
  assert.equal(
    answer.state,
    "done",
    answer.meta?.error || "Model response incomplete",
  );
  return answer;
}
async function checkDownload(id, rev) {
  const head = page.locator(".docHead:visible");
  const file = "files/" + id;
  const data = async (rev) => {
    const r = await page.request.get(
      url + "api/" + file + "/download?rev=" + rev,
    );
    assert(r.ok());
    return r.body();
  };
  await expect(head).toContainText("v" + rev);
  const download = page.waitForEvent("download");
  await head
    .getByRole("button", { name: "Herunterladen", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Kosten.xlsx", exact: true })
    .click();
  const exported = await download;
  assert.equal(exported.suggestedFilename(), "Kosten.xlsx");
  const bytes = readFileSync(await exported.path());
  assert(bytes.equals(await data(rev)), "Download differs from saved version");
  const original = readFileSync(
    resolve(import.meta.dirname, "fixtures/Kosten.xlsx"),
  );
  assert(original.equals(await data(1)), "Original changed");
  assert.deepEqual(
    (await read(file + "/versions")).map((v) => v.rev).sort(),
    [1, 2, 3].slice(0, rev),
  );
  const result = execFileSync(
    "uv",
    [
      "run",
      "--offline",
      "--frozen",
      "python",
      "-m",
      "tests.workday.check_download",
      ...(rev === 2 ? ["--v2"] : []),
      ...(reference ? ["--libreoffice"] : []),
    ],
    { input: bytes, cwd: resolve(import.meta.dirname, "..") },
  );
  assert.equal(result.toString().trim(), rev === 2 ? "3360" : "3525");
  if (reference) console.log("LibreOffice confirmed both sheets in v" + rev);
  console.log("v" + rev + " download, formulas, chart and original checked");
  if (rev !== 2) return;
  const uploaded = await page.request.post(url + "api/files", {
    headers: { "X-Chatbob": "1" },
    multipart: {
      file: {
        name: "Kosten.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: bytes,
      },
    },
  });
  assert(uploaded.ok(), "Re-upload returned " + uploaded.status());
  const copy = await uploaded.json();
  assert(copy.id && copy.id !== id);
  const { view } = await read("files/" + copy.id + "/view");
  assert.equal(view.sheets[0].cells.B3.value, 4);
  assert.equal(view.sheets[0].cells.C3.value, 165);
  console.log("Re-uploaded v2 opened as a separate document");
}
async function checkExportAndReminder(id, cell) {
  const head = page.locator(".docHead:visible");
  await cell("B3").click();
  const value = page.getByLabel("Formelzeile", { exact: true });
  await value.fill("5");
  await value.press("Enter");
  await expect(cell("D5")).toContainText("3.525");
  await button("Speichern").click();
  await button("Version speichern").click();
  await expect(head).toContainText("v3");
  await cell("D5").click();
  await expect(value).toHaveValue("=SUM(D2:D4)");
  await expect(cell("D5")).toContainText("3.525");
  if (full) {
    await button("Im Chat fragen").click();
    const current = await send(
      "Wie hoch ist jetzt die Gesamtsumme in Planung!D5? Nenne in einem Satz die Menge, den Einzelpreis und die Zeilensumme für Speicher aus dem aktuellen Stand der Datei.",
    );
    const files = current.meta.context.filter((c) => c.kind === "file");
    assert.equal(files.length, 1);
    expect(files[0]).toMatchObject({ id, rev: 3 });
    assert(!current.meta.search, "A document question triggered search");
    console.log("v3", current.meta.duration, current.text.slice(0, 800));
    await expect(page.locator(".reply .prose").last()).toContainText(/\d/);
    await capture("model-v3-1440");
    assert.match(current.text, /\b3[.\s,]?525\b/u);
    assert.match(current.text, /\b(?:5|fünf)\b/iu);
    assert.match(current.text, /\b165\b/u);
    assert.match(current.text, /\b825\b/u);
  }
  await checkDownload(id, 3);
  const box = page.getByLabel("Nachricht", { exact: true });
  await box.fill(
    "Erinnere mich am nächsten Werktag um 9 Uhr an die Kostenkontrolle.",
  );
  await box.press("Enter");
  const dialog = page.getByRole("dialog");
  const date = dialog.getByLabel("Beginn", { exact: true });
  await expect(date).toBeVisible();
  const next = await page.evaluate(() => {
    const d = new Date();
    do {
      d.setDate(d.getDate() + 1);
    } while (d.getDay() % 6 === 0);
    return d.toLocaleDateString("sv-SE") + "T09:00";
  });
  await expect(date).toHaveValue(next);
  const planned = page.waitForResponse("**/api/tasks/preview");
  await dialog.getByRole("button", { name: "Vorschau", exact: true }).click();
  const preview = await (await planned).json();
  expect(preview.schedule).toMatchObject({
    start: next,
    repeat: "once",
    channel: "internal",
    zone: "Europe/Berlin",
  });
  assert.equal(preview.next.length, 1);
  expect(preview.source).toMatchObject({ name: "Kosten.xlsx", rev: 3 });
  await expect(dialog).toContainText("Ohne Modellaufruf");
  await expect(dialog).toContainText("Kosten.xlsx · v3");
  await capture("model-deadline-1440");
  assert.deepEqual(await read("tasks"), []);
  if (peer) {
    const saved = page.waitForResponse("**/api/tasks/new");
    await dialog
      .getByRole("button", { name: "Zeitplan speichern", exact: true })
      .click();
    const receipt = await saved;
    assert(receipt.ok());
    await expect(dialog).toHaveCount(0);
    const tasks = await read("tasks");
    assert.equal(tasks.length, 1);
    expect(tasks[0]).toMatchObject({
      source: id,
      schedule: {
        start: next,
        zone: "Europe/Berlin",
        channel: "internal",
        repeat: "once",
      },
    });
    assert.equal(tasks[0].next, preview.next[0]);
    console.log("Single internal reminder saved for the original workbook");
    await peer.share(id);
  }
  return next;
}
try {
  assert.equal(
    (await read("boot")).setup,
    true,
    "This test needs an empty, disposable instance.",
  );
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.name));
  page.on("request", (r) => {
    if (r.url().endsWith("/api/send"))
      sends.push(r.postDataJSON().models.length);
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto(url);
  await page.locator("input[name=code]").fill(code);
  await page.locator("input[name=name]").fill("Mara");
  await page.locator("input[name=email]").fill("mara@example.test");
  await page
    .locator("input[name=password]")
    .fill(randomBytes(23).toString("base64url") + "!1aA");
  await page.locator("select[name=registration]").selectOption("closed");
  await button("Konto erstellen").click();
  await button("Lokales Textmodell").waitFor();
  const boot = await read("boot");
  assert(!boot.setup && boot.user.id);
  console.log("Admin created in the disposable instance");
  await button("Lokales Textmodell").click();
  const modal = page.getByRole("dialog", { name: "Lokales Textmodell" });
  const save = button("Speichern und prüfen");
  await expect(save).toBeDisabled();
  await expect(modal).toContainText("http://text:11434/v1");
  await capture("model-1440");
  await page.setViewportSize({ width: 360, height: 800 });
  await capture("model-360");
  await button("Interne Ziele für Administratoren zulassen").click();
  await button("Interne Ziele für Administratoren zulassen").waitFor({
    state: "detached",
  });
  await expect(save).toBeDisabled();
  await modal
    .getByLabel("Dieses Ziel und die aufgelösten Adressen freigeben")
    .check();
  await expect(save).toBeEnabled();
  const probe = page.waitForResponse((r) => r.url().endsWith("/probe"));
  await save.click();
  const report = await (await probe).json();
  assert.equal(report.ok, true, "Could not discover the internal model");
  assert.deepEqual(
    report.models.map((m) => m.id),
    [key],
  );
  await expect
    .poll(async () => (await read("connections")).items[0]?.models.length, {
      timeout: 15000,
    })
    .toBe(1);
  const [co] = (await read("connections")).items;
  const [model] = co.models;
  assert.equal(co.meta.url, "http://text:11434/v1");
  assert.equal(co.meta.restricted, true);
  assert.deepEqual(co.meta.allowedUsers, [boot.user.id]);
  assert.equal(co.external, false);
  assert.equal(co.meta.timeout, 600);
  assert.equal(co.meta.idle, 180);
  assert.equal(model.meta.exact, key);
  assert.equal(model.meta.context, 8192);
  assert.equal(model.meta.output, 1024);
  assert.equal(model.name, "Qwen3 4B lokal");
  assert.deepEqual(sends, []);
  console.log(
    "Local model discovered, owner-only access, limits and no implicit inference verified",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  if (speech) await setupSpeech();
  if (pair) peer = await beginPair(browser, page, output);
  await page.goto(url);
  await page.locator(".modelChoose").waitFor();
  if (!(await page.locator(".modelChoose").innerText()).includes("Qwen3")) {
    await page.locator(".modelChoose").click();
    await button("Alle Modelle & Vergleich").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Qwen3 4B lokal/ })
      .first()
      .click();
  }
  await expect(page.locator(".modelChoose")).toContainText("Qwen3 4B lokal");
  await page
    .locator(".chat input[type=file][multiple]")
    .setInputFiles(resolve(import.meta.dirname, "fixtures/Kosten.xlsx"));
  await page
    .locator(".chiprow .fileTagOpen")
    .filter({ hasText: "Kosten.xlsx" })
    .click();
  const cell = (address) =>
    page.locator('.workGrid:visible [data-cell="' + address + '"]');
  await expect(cell("D5")).toContainText("3.300");
  async function propose() {
    await cell("C3").click();
    if (!speech) await button("Mit KI bearbeiten").click();
    const price = await send(
      "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
      speech,
    );
    assert.equal(price.meta.context[0].count, 1);
    const edit = await read("edits/" + price.meta.proposal);
    assert.deepEqual(edit.changes, [
      { target: "Planung!C3", before: 150, value: 165 },
    ]);
    if (!speech) await button("Änderungen prüfen").last().click();
    await expect(page.locator(".diff")).toHaveCount(4);
    await expect(
      page.locator(".diff ins").filter({ hasText: "3360" }),
    ).toHaveCount(2);
    return price;
  }
  if (full) {
    const first = await propose();
    const id = first.meta.context[0].id;
    await peer?.privateFile(id);
    await capture("model-discard-1440");
    await button("Verwerfen").click();
    await expect(cell("D5")).toContainText("3.300");
    await expect(page.locator(".docHead:visible")).toContainText("v1");
    assert.deepEqual(
      (await read("files/" + id + "/versions")).map((v) => v.rev),
      [1],
    );
    console.log("Discarded first proposal", first.meta.duration);
  }
  const price = await propose();
  await button("Annehmen").click();
  await button("Version speichern").click();
  await expect(cell("D5")).toContainText("3.360");
  await expect(page.locator(".docHead:visible")).toContainText("v2");
  await peer?.privateFile(price.meta.context[0].id);
  if (full) await checkDownload(price.meta.context[0].id, 2);
  await cell("C3").click();
  if (!speech) await button("Im Chat fragen").click();
  const answer = await send(
    reference
      ? "Warum sind das 60 Euro mehr?"
      : "Warum sind das 60 Euro mehr? Erkläre mir in einem Satz, wie die Menge und der alte und neue Einzelpreis für Speicher zusammenhängen.",
    speech,
  );
  const ref = answer.meta.context.find((c) => c.kind === "file");
  assert.equal(ref.id, price.meta.context[0].id);
  assert.equal(ref.count, 4);
  assert.equal(ref.rev, 2);
  assert.equal(Number(ref.difference.difference), 60);
  assert.equal(ref.difference.factor, "Planung!B3");
  assert.equal(ref.difference.target, "Planung!C3");
  if (reference) {
    console.log("v2", answer.meta.duration, answer.text.slice(0, 800));
    assert.match(answer.text, /\b(?:4|vier)\b/iu);
    for (const amount of [60, 150, 165])
      assert.match(answer.text, new RegExp("\\b" + amount + "\\b"));
  }
  const calculation = page.locator(".documentSources .sourceDifference");
  await expect(calculation).toContainText("Lokal nachgerechnet");
  await expect(calculation).toContainText(
    "Einzelpreis 150,00 € → 165,00 € · Menge 4 (unverändert)",
  );
  await expect(calculation).toContainText("4 × (165,00 € − 150,00 €)");
  await calculation.scrollIntoViewIfNeeded();
  await capture("model-reply-1440");
  if (speech) await button("Auflegen").click();
  const reminder = await checkExportAndReminder(ref.id, cell);
  assert.deepEqual(sends, full ? [1, 1, 1, 1] : [1, 1]);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      model: key,
      ownerOnly: true,
      limits: [8192, 1024],
      cell: "Planung!C3",
      totals: [3300, 3360, 3525],
      reminderPreview: reminder,
      secondAccount: pair,
      milliseconds: [price.meta.duration, answer.meta.duration],
      recognizer: speech ? engine : undefined,
      inputVoice: windowsSample ? voice : speech ? "espeak-ng" : undefined,
      samples,
      reply: answer.text.slice(0, 750),
    }),
  );
} finally {
  await browser.close();
}

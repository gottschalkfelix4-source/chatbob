// Runs only against the throw-away TLS stack set up by tests.ops_smoke.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { firstWorkbook } from "./ops_workbook.mjs";

const [url, pin] = process.argv.slice(2);
assert.match(url, /^https:\/\/127\.0\.0\.1:\d+\/chatbob$/);
const browser = await chromium.launch({
  args: ["--ignore-certificate-errors-spki-list=" + pin],
});
try {
  const page = await browser.newPage({
    locale: "de-DE",
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(12000);
  const admin = JSON.parse(readFileSync(0, "utf8"));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const errors = [];
  const workspace = [];
  page.on("request", (req) => {
    if (/\/assets\/Workspace-[^/]+\.js$/.test(new URL(req.url()).pathname))
      workspace.push(req.url());
  });
  page.on("pageerror", (e) => errors.push(e.name));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(url).origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto(url + "/");
  await page.locator("input[name=email]").fill(admin.email);
  await page.locator("input[name=password]").fill(admin.password);
  assert.equal(workspace.length, 0);
  await button("Anmelden").click();
  await button("Verwaltung").waitFor();
  assert.equal(workspace.length, 1);
  const workbook = await firstWorkbook(page);
  await button("Verwaltung").click();
  await button("Lokale Sprache").click();
  const allow = button("Interne Ziele für Administratoren zulassen");
  await allow.click();
  await allow.waitFor({ state: "detached" });
  const save = button("Speichern und prüfen");
  assert(await save.isDisabled());
  await page
    .getByLabel("Dieses Ziel und die aufgelösten Adressen freigeben")
    .check();
  const result = page.waitForResponse((r) => r.url().endsWith("/probe"));
  await save.click();
  const report = await (await result).json();
  assert.equal(
    report.ok,
    true,
    "The speech model list should be reachable in the internal network",
  );
  assert.deepEqual(report.assigned, { stt: "vosk-small", tts: "espeak-ng" });
  await page.getByText(/Unter Dienste zugeordnet/).waitFor();
  await button("Sprachdienste prüfen").click();
  const dialog = page.getByRole("dialog", { name: "Sprachdienste prüfen" });
  const measurements = {};
  for (const [language, word] of [
    ["de", "tag"],
    ["en", "day"],
  ]) {
    await dialog.getByLabel("Sprache der Hörprobe").selectOption(language);
    const audio = page.waitForResponse((r) => r.url().endsWith("/voice/tts"));
    const input = page.waitForResponse((r) => r.url().endsWith("/voice/stt"));
    await button("Hörprobe und Erkennung starten").click();
    const wav = await (await audio).body();
    assert.equal(wav.toString("ascii", 0, 4), "RIFF");
    const { text } = await (await input).json();
    assert(text.toLowerCase().includes(word));
    await dialog.getByText(text, { exact: true }).last().waitFor();
    const player = dialog.locator("audio");
    await player.evaluate(async (audio) => {
      audio.muted = true;
      await audio.play();
    });
    await page.waitForFunction(
      () => document.querySelector("[role=dialog] audio")?.currentTime > 0,
    );
    await player.evaluate((audio) => audio.pause());
    measurements[language] = {
      wavBytes: wav.length,
      keyword: true,
      playable: true,
    };
  }
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await page.locator("audio").count(), 0);
  assert.equal(await button("Modell hinzufügen").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      adminSetup: true,
      workspaceAfterLogin: true,
      workbook,
      network: "speech",
      assigned: report.assigned,
      measurements,
    }),
  );
} finally {
  await browser.close();
}

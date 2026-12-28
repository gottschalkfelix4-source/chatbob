import { defineConfig } from "@playwright/test";
import path from "node:path";
import { randomUUID } from "node:crypto";

const cwd = path.resolve(import.meta.dirname, "../..");
const host = "http://127.0.0.1:18461";
const runId = randomUUID();
export default defineConfig({
  metadata: { runId },
  globalTeardown: "./checks_teardown.ts",
  testDir: ".",
  testMatch: "checks.spec.ts",
  outputDir: "../../.local/voice-checks/results",
  timeout: 135000,
  expect: { timeout: 22000 },
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: host,
    actionTimeout: 12000,
    trace: "off",
    screenshot: "only-on-failure",
    viewport: { width: 1512, height: 960 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    permissions: [],
    launchOptions: {
      args: ["--mute-audio", "--disable-background-networking"],
    },
  },
  webServer: [
    {
      cwd,
      command: "uv run --offline --frozen python -m tests.voice.checks_server",
      env: { VOICE_CHECKS_ID: runId },
      url: "http://127.0.0.1:18460/api/ping",
      timeout: 90000,
      reuseExistingServer: false,
    },
    {
      cwd,
      command: "node tests/voice/checks_ui.mjs",
      url: host + "/",
      timeout: 90000,
      reuseExistingServer: false,
    },
  ],
});

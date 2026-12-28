import { defineConfig } from "@playwright/test";
import path from "node:path";
import { randomUUID } from "node:crypto";

const cwd = path.resolve(import.meta.dirname, "../..");
const runId = randomUUID();
const host = "http://127.0.0.1:18464/lab/";
export default defineConfig({
  metadata: { runId },
  globalTeardown: "./teardown.ts",
  testDir: ".",
  testMatch: "events.spec.ts",
  outputDir: "../../.local/event-checks/results",
  timeout: 60000,
  expect: { timeout: 8000 },
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: host,
    actionTimeout: 9500,
    trace: "off",
    screenshot: "off",
    viewport: { width: 1440, height: 910 },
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
      command: "uv run --offline --frozen python -m tests.events.ui_server",
      env: { EVENT_UI_RUN: runId },
      url: "http://127.0.0.1:18463/api/ping",
      timeout: 60000,
      reuseExistingServer: false,
    },
    {
      cwd,
      command: "node tests/events/ui.mjs",
      url: host,
      timeout: 60000,
      reuseExistingServer: false,
    },
  ],
});

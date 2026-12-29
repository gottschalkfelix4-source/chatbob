import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const cwd = resolve(import.meta.dirname, "../..");
const baseURL = "http://127.0.0.1:18474";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  outputDir: resolve(cwd, ".local/voice-tasks/results"),
  workers: 1,
  timeout: 75000,
  expect: { timeout: 10000 },
  use: {
    baseURL,
    actionTimeout: 10000,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    viewport: { width: 1440, height: 900 },
    permissions: [],
    trace: "off",
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--disable-background-networking", "--mute-audio"],
    },
  },
  webServer: {
    cwd,
    command:
      "node tests/voice_tasks/site.mjs && uv run --offline --frozen python -B -m tests.voice_tasks.server",
    url: baseURL + "/api/ping",
    timeout: 120000,
    reuseExistingServer: false,
  },
});

import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const cwd = resolve(import.meta.dirname, "../..");
const baseURL = "http://127.0.0.1:18461";
export default defineConfig({
  testDir: ".",
  testMatch: "capture.spec.ts",
  outputDir: "../../.local/voice_shots-checks/results",
  workers: 1,
  timeout: 100000,
  expect: { timeout: 15000 },
  use: {
    baseURL,
    locale: "de-DE",
    colorScheme: "dark",
    deviceScaleFactor: 1,
    timezoneId: "Europe/Berlin",
    viewport: { width: 1440, height: 900 },
    actionTimeout: 9000,
    trace: "off",
    screenshot: "only-on-failure",
    permissions: [],
    launchOptions: {
      args: ["--disable-background-networking", "--mute-audio"],
    },
  },
  webServer: [
    {
      cwd,
      command: "uv run --offline --frozen python -m tests.voice_shots.server",
      url: "http://127.0.0.1:18460/api/ping",
      timeout: 60000,
      reuseExistingServer: false,
    },
    {
      cwd,
      command: "node tests/accessibility/site.mjs",
      url: baseURL + "/",
      timeout: 60000,
      reuseExistingServer: false,
    },
  ],
});

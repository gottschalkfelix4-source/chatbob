import { defineConfig } from "@playwright/test";
import path from "node:path";

const cwd = path.resolve(import.meta.dirname, "../..");
const host = "http://127.0.0.1:18638";
export default defineConfig({
  testDir: ".",
  testMatch: [
    "voice.spec.ts",
    "focus.spec.ts",
    "commands.spec.ts",
    "microphone.spec.ts",
    "transcript.spec.ts",
  ],
  outputDir: "../../.local/voice-build/results",
  timeout: 60000,
  expect: { timeout: 10000 },
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: host,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    permissions: [],
    launchOptions: { args: ["--mute-audio"] },
  },
  webServer: [
    {
      cwd,
      command: "uv run python -m tests.voice.ui_server",
      url: "http://127.0.0.1:18637/api/ping",
      timeout: 90000,
      reuseExistingServer: false,
    },
    {
      cwd,
      command: "node tests/voice/ui.mjs",
      url: host + "/",
      timeout: 90000,
      reuseExistingServer: false,
    },
  ],
});

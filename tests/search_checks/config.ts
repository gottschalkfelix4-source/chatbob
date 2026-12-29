import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const cwd = resolve(import.meta.dirname, "../..");
const baseURL = "http://127.0.0.1:18461";
export default defineConfig({
  testDir: "..",
  testMatch: ["**/search.spec.ts", "**/search_checks/workspace.spec.ts"],
  outputDir: "../../.local/search_checks-checks/results",
  workers: 1,
  timeout: 50000,
  expect: { timeout: 15000 },
  use: {
    baseURL,
    locale: "de-DE",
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
      command: "uv run --offline --frozen python -m tests.search_checks.server",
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

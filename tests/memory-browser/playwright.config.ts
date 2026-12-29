import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const host = "http://127.0.0.1:18440";
const root = fileURLToPath(new URL("../../", import.meta.url));
export default defineConfig({
  testDir: "..",
  testMatch: [
    "**/ui/privacy.spec.ts",
    "**/memory-browser/flows.spec.ts",
    "**/memory-browser/automatic.spec.ts",
    "**/memory-browser/preview.spec.ts",
  ],
  grep: /T17/,
  outputDir: root + "/.local/memory-browser/test-results",
  timeout: 45000,
  expect: { timeout: 6000 },
  workers: 1,
  use: {
    baseURL: host,
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "uv run --frozen python -m tests.memory_browser",
    cwd: root,
    url: host + "/api/ping",
    timeout: 60000,
    reuseExistingServer: false,
  },
});

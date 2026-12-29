import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
import { address as baseURL } from "./base";
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  workers: 1,
  timeout: 40000,
  expect: { timeout: 6000 },
  outputDir: root + "/.local/operations-ui/test-results",
  use: {
    actionTimeout: 5500,
    baseURL,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    screenshot: "off",
    trace: "off",
    video: "off",
  },
  webServer: {
    command: "uv run --offline --frozen python -m tests.operations.ui_server",
    cwd: root,
    url: baseURL + "api/ping",
    reuseExistingServer: false,
    timeout: 60000,
  },
});

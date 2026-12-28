import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

const host = "http://127.0.0.1:18422";
export default defineConfig({
  testDir: ".",
  testMatch: "test_document_checks_ui.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 50000,
  expect: { timeout: 10000 },
  outputDir: resolve(".local/document-checks/results"),
  use: {
    baseURL: host,
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command: "uv run python -m tests.test_document_checks_ui_server",
    cwd: resolve("."),
    url: host + "/api/ping",
    timeout: 50000,
    reuseExistingServer: false,
  },
});

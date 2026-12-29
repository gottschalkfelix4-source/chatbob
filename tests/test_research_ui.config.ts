import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const host = "http://127.0.0.1:18183";
export default defineConfig({
  testDir: ".",
  testMatch: [
    "test_research_ui.spec.ts",
    "test_tools_ui.spec.ts",
    "test_analysis_ui.spec.ts",
    "test_tasks_ui.spec.ts",
    "test_csv_ui.spec.ts",
    "test_knowledge_ui.spec.ts",
    "test_av_ui.spec.ts",
  ],
  timeout: 28000,
  expect: { timeout: 6000 },
  workers: 1,
  fullyParallel: false,
  outputDir: resolve(".local/research-ui/results"),
  use: {
    baseURL: host,
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command: "uv run python -m tests.test_research_ui_server",
    cwd: resolve("."),
    url: host + "/api/ping",
    timeout: 50000,
    reuseExistingServer: false,
  },
});

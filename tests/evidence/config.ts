import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const baseURL = "http://127.0.0.1:18520";
export default defineConfig({
  testDir: ".",
  outputDir: root + "/.local/evidence-ui/results",
  workers: 1,
  timeout: 30000,
  expect: { timeout: 5000 },
  use: {
    baseURL,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    command: "uv run --frozen --offline python -m tests.evidence.ui_server",
    cwd: root,
    url: baseURL + "/api/ping",
    reuseExistingServer: false,
    timeout: 50000,
  },
});

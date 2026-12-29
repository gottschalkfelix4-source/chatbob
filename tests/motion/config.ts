import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:18234";
const tour = process.env.CHATBOB_MOTION_TOUR === "1";
export default defineConfig({
  testDir: ".",
  testMatch: tour ? "tour.ts" : "*.spec.ts",
  outputDir: "../../.local/motion/results",
  timeout: tour ? 90000 : 50000,
  workers: 1,
  use: {
    baseURL,
    locale: "de-DE",
    screenshot: "only-on-failure",
    trace: tour ? "off" : "retain-on-failure",
  },
  webServer: {
    command: "uv run --offline --frozen python -B -m tests.motion.server",
    cwd: process.cwd(),
    url: baseURL + "/api/ping",
    timeout: 75000,
  },
});

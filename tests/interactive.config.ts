import { defineConfig } from "@playwright/test";

// Only the throwaway TLS fixture in tests/ops_interactive.py. No external URL parameter.
export default defineConfig({
  testDir: ".",
  testMatch: "interactive.spec.ts",
  outputDir: ".local/interactive-results",
  workers: 1,
  timeout: 75000,
  use: {
    baseURL: "http://127.0.0.1:18570",
    actionTimeout: 7000,
    locale: "de-DE",
    trace: "off",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  projects: ["chromium", "firefox", "webkit"].map((name) => ({
    name,
    use: { browserName: name as "chromium" | "firefox" | "webkit" },
  })),
});

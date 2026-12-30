import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

// The single, throw-away certificate is pinned for this isolated Chromium session.
// No system trust-store changes or blanket TLS bypass.
const [url, publicKeyPin] = process.argv.slice(2);
const browser = await chromium.launch({
  args: ["--ignore-certificate-errors-spki-list=" + publicKeyPin],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(url).origin
      ? route.continue()
      : route.abort(),
  );
  const boot = page.waitForResponse(
    (response) => response.url() === url + "/api/boot" && response.ok(),
  );
  const index = await page.goto(url);
  assert(index.ok());
  assert.equal(page.url(), url + "/");
  assert.equal((await (await boot).json()).setup, true);
  await page
    .locator("input")
    .first()
    .waitFor({ state: "visible", timeout: 8000 });
  const info = await page.evaluate(() => ({
    secure: window.isSecureContext,
    microphoneAPI: typeof navigator.mediaDevices?.getUserMedia === "function",
    setupScripts: performance
      .getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
      .map((entry) => ({
        file: new URL(entry.name).pathname.split("/").at(-1),
        bytes: entry.decodedBodySize,
      })),
    appScript: Array.from(document.scripts).some((script) =>
      script.src.startsWith(location.href + "assets/"),
    ),
  }));
  assert(info.secure && info.microphoneAPI && info.appScript);
  assert(info.setupScripts.length > 0);
  assert(!info.setupScripts.some(({ file }) => /^Workspace-/.test(file)));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ chromium: browser.version(), ...info }));
} finally {
  await browser.close();
}

// Launch in a fresh Chromium profile, allowing only the temporary loopback origin.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const [url, pin] = process.argv.slice(2);
const account = JSON.parse(readFileSync(0, "utf8"));
assert(/^https:\/\/127\.0\.0\.1:\d+\/labor\/chatbob$/.test(url));
const browser = await chromium.launch({
  args: ["--ignore-certificate-errors-spki-list=" + pin],
});
let step = "login";
try {
  const page = await browser.newPage({
    locale: "de-DE",
    viewport: { width: 1400, height: 900 },
  });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(url).origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto(url + "/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.locator("input[name=email]").fill(account.email);
  await page.locator("input[name=password]").fill(account.password);
  await button("Anmelden").click();
  step = "profile";
  await page.locator(".sidebar .profile").click();
  await page
    .getByRole("menuitem", { name: "Einstellungen", exact: true })
    .click();
  await page.getByText("Sicherheit", { exact: true }).click();
  step = "scope";
  await page.locator('[data-setting="api"] button').click();
  await page.getByLabel("Bezeichnung", { exact: true }).fill("HTTPS-Test");
  await page.getByLabel("Gültigkeit in Tagen").fill("3");
  assert(await button("Schlüssel erzeugen").isDisabled());
  await page.getByRole("checkbox", { name: /Nur lokale Modelle/ }).check();
  await page.getByRole("checkbox", { name: /Offline/ }).check();
  step = "issue";
  await button("Schlüssel erzeugen").click();
  const code = page.locator("code.route");
  await code.waitFor({ state: "visible" });
  const token = await code.textContent();
  assert(token.startsWith("cb_"));
  assert(await page.getByText(url + "/api/v1/", { exact: true }).isVisible());
  const scope = async () =>
    page.evaluate(
      async ({ url, token }) => {
        const response = await fetch(url + "/api/v1/scope", {
          credentials: "omit",
          headers: { Authorization: "Bearer " + token },
        });
        if (response.status !== 200) return { status: response.status };
        const body = await response.json();
        return {
          status: response.status,
          models: body.models.length,
          localOnly: body.localOnly,
          actions: body.actions,
        };
      },
      { url, token },
    );
  step = "permissions";
  assert.deepEqual(await scope(), {
    status: 200,
    models: 1,
    localOnly: true,
    actions: ["chat"],
  });
  await button("Gesichert").click();
  await code.waitFor({ state: "detached" });
  assert(
    !(await page.evaluate(
      (token) =>
        [
          document.body.innerText,
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
        ].some((x) => x.includes(token)),
      token,
    )),
  );
  const entry = page.locator(".entry").filter({ hasText: "HTTPS-Test" });
  await entry.locator("summary").click();
  assert((await entry.innerText()).includes("Nur lokal"));
  assert((await entry.innerText()).includes("Offline"));
  assert((await entry.innerText()).includes("Audit-Referenz"));
  step = "revoke";
  await entry.getByRole("button", { name: "Widerrufen" }).click();
  await entry.waitFor({ state: "detached" });
  assert.deepEqual(await scope(), { status: 401 });
  step = "voice";
  const live = await page.evaluate(async () => {
    const catalog = await (await fetch("./api/catalog")).json();
    const { connection, rev, model, transcriptionModel, voice } =
      catalog.services.realtime;
    const plan = await fetch("./api/voice/realtime/plan", {
      method: "POST",
      headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
      body: JSON.stringify({
        connection,
        connectionRev: rev,
        model,
        transcriptionModel,
        voice,
        language: "de",
        local: true,
      }),
    });
    const { ticket, external } = await plan.json();
    if (!plan.ok || external !== false || !ticket) throw new Error("plan");
    const target = new URL("./api/voice/realtime", location.href);
    target.protocol = "wss:";
    return await new Promise((resolve, reject) => {
      const ws = new WebSocket(target);
      ws.binaryType = "arraybuffer";
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("timeout"));
      }, 15000);
      let bytes = 0,
        question = false,
        answer = false;
      ws.onopen = () => ws.send(ticket);
      ws.onerror = () => reject(new Error("upgrade"));
      ws.onclose = () => {
        clearTimeout(timer);
        reject(new Error("closed"));
      };
      ws.onmessage = ({ data }) => {
        if (data instanceof ArrayBuffer) {
          const pcm = new Uint8Array(data);
          if (pcm.some((byte) => byte !== 0)) return reject(new Error("audio"));
          bytes += pcm.byteLength;
          return;
        }
        const event = JSON.parse(data);
        if (event.type === "ready") {
          ws.send(new Uint8Array(4800));
          ws.send("commit");
        }
        if (event.type === "question")
          question = event.final && event.text === "Testfrage";
        if (event.type === "answer")
          answer = event.final && event.text === "Testantwort";
        if (event.type === "playback" && event.ms === 2000)
          ws.send("played:2000");
        if (event.type === "error") reject(new Error("turn"));
        if (event.type === "done") {
          clearTimeout(timer);
          resolve({ bytes, question, answer });
          ws.close();
        }
      };
    });
  });
  assert.deepEqual(live, { bytes: 96000, question: true, answer: true });
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      profile: true,
      localOnly: true,
      shownOnce: true,
      revoked: 401,
      live,
    }),
  );
} catch {
  // Avoid printing credentials or a DOM dump.
  console.error("Synthetic API profile check failed at " + step);
  process.exitCode = 1;
} finally {
  await browser.close();
}

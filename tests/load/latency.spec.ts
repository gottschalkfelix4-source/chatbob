import {
  test,
  expect,
  type Page,
  type APIRequestContext,
  type BrowserContext,
} from "@playwright/test";
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const headers = { "X-Chatbob": "1" };
const accounts = 2,
  parallel = 8,
  rounds = 3,
  stops = 20;
const times = new Map<string, number[]>();
function record(key: string, x: number) {
  expect(Number.isFinite(x), key + " must be measured").toBe(true);
  if (!times.has(key)) times.set(key, []);
  times.get(key)!.push(x);
}
function report(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const pct = (q: number) =>
    Math.round(sorted[Math.ceil(sorted.length * q) - 1] * 10) / 10;
  return { n: sorted.length, p50: pct(0.5), p95: pct(0.95), max: pct(1) };
}
async function get(c: APIRequestContext, path: string) {
  const res = await c.get("/api/" + path, { headers });
  expect(res.ok(), path + " HTTP " + res.status()).toBe(true);
  return res.json();
}

async function start(page: Page, text: string) {
  const field = page.getByLabel("Nachricht", { exact: true });
  await field.fill(text);
  // Start the clock in the page, in the capturing phase of the real keyboard
  // event. Read only visible elements and allow the next paint before recording.
  await page.evaluate(() => {
    const before = document.querySelectorAll(".reply").length;
    const marks: Record<string, number> = {};
    const input =
      document.querySelector<HTMLTextAreaElement>(".composer textarea")!;
    const element = (el: Element | null) =>
      !!el &&
      el.getBoundingClientRect().height > 0 &&
      el.getBoundingClientRect().top < innerHeight &&
      el.getBoundingClientRect().bottom >= 0;
    const state = window as typeof window & {
      timings?: Record<string, number>;
    };
    state.timings = marks;
    input.addEventListener(
      "keydown",
      () => {
        const origin = performance.now();
        const elapsed = () => performance.now() - origin;
        function measure() {
          const replies = document.querySelectorAll(".reply");
          const reply =
            replies.length > before ? replies[replies.length - 1] : null;
          const activity = reply?.querySelector(".answerActivity") || reply;
          const meter = document.querySelector(".composeWrap .submissionMeter");
          // Separate the local check indicator from the confirmed message.
          // The indicator is small, so verify it is painted above the input.
          let feedback = activity;
          if (meter && element(meter)) {
            const r = meter.getBoundingClientRect();
            if (
              meter.contains(
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ),
              ) &&
              getComputedStyle(meter).visibility === "visible" &&
              Number(getComputedStyle(meter).opacity) > 0
            )
              feedback = meter;
          }
          if (!marks.acceptedQueued && element(activity)) {
            marks.acceptedQueued = elapsed();
            requestAnimationFrame(() => (marks.accepted = elapsed()));
          }
          const prose = reply?.querySelector(".prose");
          if (!marks.feedbackQueued && element(feedback)) {
            marks.feedbackQueued = elapsed();
            requestAnimationFrame(() => (marks.feedback = elapsed()));
          }
          if (
            !marks.outputQueued &&
            prose?.textContent?.trim() &&
            element(prose)
          ) {
            marks.outputQueued = elapsed();
            requestAnimationFrame(() => (marks.output = elapsed()));
          }
          if (!marks.outputQueued && elapsed() < 30000)
            requestAnimationFrame(measure);
        }
        requestAnimationFrame(measure);
      },
      { once: true, capture: true },
    );
  });
  const [send] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/send", {
      timeout: 30000,
    }),
    field.press("Enter"),
  ]);
  expect(send.ok(), "send HTTP " + send.status()).toBe(true);
  const { chat, answers } = await send.json();
  await page.waitForFunction(() => !!(window as any).timings?.output, null, {
    timeout: 30000,
  });
  const metrics = await page.evaluate(() => (window as any).timings);
  return { chat, message: answers[0], metrics };
}
async function turn(p: Page, n: number) {
  const { chat, message, metrics } = await start(
    p,
    "Erkläre die Kostenarten für Anfrage " + n + ".",
  );
  await expect(p.locator(".reply .prose").last()).toContainText(
    "Arbeitsmappe",
    { timeout: 30000 },
  );
  await expect(
    p.getByRole("button", { name: "Stoppen", exact: true }),
  ).toHaveCount(0);
  const data = await get(p.request, "chats/" + chat);
  const newer = data.messages.find((x: { id: string }) => x.id === message);
  expect(newer.state).toBe("done");
  record("feedback", metrics.feedback);
  record("accepted", metrics.accepted);
  record("visibleText", metrics.output);
  record("queue", newer.meta.queueMs);
  record("providerFirst", newer.meta.providerFirstMs);
}
async function stop(p: Page, n: number) {
  await start(p, "Gib eine lange Antwort für Stopptest " + n + ".");
  const button = p.getByRole("button", { name: "Stoppen", exact: true });
  await button.evaluate((b) => {
    b.addEventListener(
      "click",
      () => {
        const start = performance.now();
        function check() {
          const reply = Array.from(document.querySelectorAll(".reply")).at(-1);
          if (reply?.textContent?.includes("Gestoppt")) {
            requestAnimationFrame(() => {
              (window as any).timings.stopped = performance.now() - start;
            });
          } else if (performance.now() - start < 10000)
            requestAnimationFrame(check);
        }
        requestAnimationFrame(check);
      },
      { once: true, capture: true },
    );
  });
  await button.click();
  await p.waitForFunction(() => !!(window as any).timings.stopped, null, {
    timeout: 10000,
  });
  record(
    "visibleStop",
    await p.evaluate(() => (window as any).timings.stopped),
  );
  await expect
    .poll(async () => (await get(p.request, "__load")).providerActive)
    .toBe(0);
}
async function workbook(req: APIRequestContext, file: string) {
  for (let i = 0; i < 8; i++) {
    const t = performance.now();
    const res = await req.post("/api/files/" + file + "/preview", {
      headers,
      data: {
        base: 1,
        changes: [{ target: "Planung!C3", before: 150, value: 165 }],
      },
    });
    expect(res.ok()).toBe(true);
    const data = await res.json();
    expect(data.view.sheets[1].cells.B1.value).toBe(3360);
    record("officePreview", performance.now() - t);
  }
}
async function history(req: APIRequestContext) {
  for (let i = 0; i < 10; i++) {
    const t = performance.now();
    const data = await get(req, "items?kind=chat&limit=60&offset=" + 60 * i);
    expect(data.count).toBeGreaterThanOrEqual(1200);
    expect(data.items).toHaveLength(60);
    record("historyPage", performance.now() - t);
  }
}

test("eight actual workspaces, document recalculation, history and cancellation", async ({
  browser,
  baseURL,
}) => {
  const users: BrowserContext[] = [];
  const files: string[] = [];
  const pages: Page[] = [];
  const errors: string[] = [];
  try {
    for (let i = 0; i < accounts; i++) {
      const ctx = await browser.newContext({
        baseURL,
        viewport: { width: 1366, height: 768 },
        locale: "de-DE",
        serviceWorkers: "block",
      });
      users.push(ctx);
      await ctx.route("**/*", (route) =>
        new URL(route.request().url()).origin === baseURL
          ? route.continue()
          : route.abort(),
      );
      const login = await ctx.request.post("/api/login", {
        headers,
        data: {
          email: "user" + i + "@example.test",
          password: "Test only! local 390",
        },
      });
      expect(login.ok()).toBe(true);
      const docs = await get(ctx.request, "items?kind=file");
      files.push(docs.items[0].id);
      const chats = await get(ctx.request, "items?kind=chat&limit=10");
      for (let j = 0; j < parallel / accounts; j++) {
        const page = await ctx.newPage();
        page.on("pageerror", (e) => errors.push(e.name));
        pages.push(page);
        await page.goto("/#chat/" + chats.items[j].id);
        await expect(page.locator(".reply .prose")).toContainText("150 Euro");
        await expect(
          page.getByLabel("Nachricht", { exact: true }),
        ).toBeEditable();
      }
    }
    expect(new Set(files).size).toBe(accounts);
    for (let round = 0; round < rounds; round++) {
      const user = round % accounts;
      await Promise.all([
        ...pages.map((p, i) => turn(p, round * parallel + i)),
        workbook(users[user].request, files[user]),
        history(users[1 - user].request),
      ]);
    }
    for (let i = 0; i < stops; i++) await stop(pages[i % pages.length], i);
    const env = await get(users[0].request, "__load");
    expect(env.providerPeak).toBe(1);
    expect(env.calls).toBe(parallel * rounds + stops);
    expect(errors).toEqual([]);
    const result = {
      utc: new Date().toISOString(),
      browser: browser.version(),
      viewport: [1366, 768],
      accounts,
      parallel,
      rounds,
      stops,
      ...env,
      errors,
      latencyMs: Object.fromEntries(
        [...times.entries()].map(([key, values]) => [key, report(values)]),
      ),
    };
    console.log(JSON.stringify(result));
    writeFileSync(
      ".local/load-ui/report.json",
      JSON.stringify(result, null, 2) + "\n",
    );
  } finally {
    await Promise.all(users.map((ctx) => ctx.close()));
  }
});

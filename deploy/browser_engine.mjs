// A fresh Chromium process for each Unix connection. No storage state is imported,
// exported or reused. Fetch is fulfilled only with the app's approved replies.
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const queueSize = 24;
const requestTTL = 90_000;
const timeout = 20 * 60_000;
const permittedTypes = new Set([
  "Document",
  "Stylesheet",
  "Image",
  "Font",
  "Script",
  "XHR",
  "Fetch",
]);
const keys = new Set([
  "Enter",
  "Space",
  "Tab",
  "Shift+Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Control+a",
]);
const clean = (value) =>
  String(value || "")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim()
    .slice(0, 100);
const headerNames = new Set([
  "accept",
  "content-type",
  "cookie",
  "origin",
  "x-csrf-token",
  "x-xsrf-token",
  "x-requested-with",
  "authorization",
]);

function ensure(ok) {
  if (!ok) throw new Error("invalid");
}
const ignore = () => {};
export async function launch() {
  const b = await chromium.launch({
    executablePath: "/usr/lib/chromium/chromium-headless-shell",
    chromiumSandbox: true,
    timeout: 12_000,
    args: [
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-notifications",
      "--disable-component-update",
      "--disable-breakpad",
      "--disable-client-side-phishing-detection",
      "--no-pings",
      "--no-first-run",
      "--js-flags=--jitless",
      "--disable-webrtc",
      "--disable-plugins",
    ],
    env: { HOME: "/tmp", LANG: "C.UTF-8", PATH: "/usr/bin:/bin" },
  });
  return b;
}

function pack({ request: r, resourceType }, origin) {
  const u = new URL(r.url);
  ensure(
    u.protocol === "https:" &&
      u.origin === origin &&
      !u.username &&
      !u.password &&
      !u.hash &&
      r.url.length < 2049,
  );
  ensure(
    permittedTypes.has(resourceType) && ["GET", "POST"].includes(r.method),
  );
  const headers = {};
  for (const [k, v] of Object.entries(r.headers)) {
    const key = k.toLowerCase();
    if (headerNames.has(key)) headers[key] = v;
  }
  ensure(!headers.origin || headers.origin === origin);
  ensure(JSON.stringify(headers).length <= 24 * 1024);
  // A file part is not retrievable as bytes. Never reconstruct form data from
  // a lossy text representation, and never permit uploads from the worker.
  const chunks = r.postDataEntries ?? [];
  ensure(
    !r.hasPostData ||
      (chunks.length && chunks.every((c) => typeof c.bytes === "string")),
  );
  const data = Buffer.concat(chunks.map((c) => Buffer.from(c.bytes, "base64")));
  ensure(data.length <= 48 * 1024 && (!data.length || r.method === "POST"));
  return {
    method: r.method,
    url: r.url,
    kind: resourceType,
    headers,
    body: data.toString("base64"),
  };
}

// These functions run in a private JS world, with the site's own DOM but without
// its overridable global functions. No script from a control command is evaluated.
function outline() {
  const target = document.activeElement;
  const textBox =
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement &&
      /^(text|url|password|search|tel|email|number)$/.test(target.type)) ||
    target?.isContentEditable;
  const editable = !!(textBox && !target.readOnly && !target.disabled);
  const secret =
    editable &&
    (target.type === "password" ||
      /^(current-password|new-password|one-time-code)$/.test(
        target.autocomplete,
      ));
  if (
    globalThis.active !== target ||
    globalThis.masked !== secret ||
    !globalThis.focusKey
  ) {
    globalThis.masked = secret;
    globalThis.active = target;
    globalThis.focusKey = crypto.randomUUID();
  }
  const visible = [];
  const controls = document.querySelectorAll(
    'h1,h2,h3,p,a[href],button,label,input,textarea,select,summary,[role="button"],[role="link"],[role="heading"]',
  );
  for (
    let i = 0;
    i < Math.min(controls.length, 800) && visible.length < 48;
    i++
  ) {
    const el = controls[i];
    const rect = el.getBoundingClientRect();
    const x = Math.floor(
      (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2,
    );
    const y = Math.floor(
      (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2,
    );
    if (
      !rect.width ||
      !rect.height ||
      !el.contains(document.elementFromPoint(x, y))
    )
      continue;
    const tag = el.tagName.toLowerCase();
    const label = (
      el.getAttribute("aria-label") ||
      el.labels?.[0]?.innerText ||
      (["input", "select", "textarea"].includes(tag)
        ? el.getAttribute("placeholder") || el.type
        : el.innerText) ||
      ""
    ).slice(0, 100);
    if (label.trim())
      visible.push({
        tag,
        label,
        x,
        y,
        action: !["h1", "h2", "h3", "p", "label"].includes(tag),
      });
  }
  return { editable, secret, focus: globalThis.focusKey, visible };
}

function insertIntoFocus(secret, focus, value) {
  const target = document.activeElement;
  if (
    !target ||
    target !== globalThis.active ||
    focus !== globalThis.focusKey ||
    !target.matches(":focus") ||
    !!(
      target.type === "password" ||
      /^(current-password|new-password|one-time-code)$/.test(
        target.autocomplete,
      )
    ) !== secret
  )
    return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  ) {
    if (target.readOnly || target.disabled || target.type === "file")
      return false;
    const before = target.value,
      start = target.selectionStart ?? before.length,
      end = target.selectionEnd ?? before.length;
    const text = before.slice(0, start) + value + before.slice(end);
    if (target.maxLength >= 0 && text.length > target.maxLength) return false;
    target.value = text;
    if (target.selectionStart !== null)
      target.setSelectionRange(start + value.length, start + value.length);
    target.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: "insertText",
        data: value,
      }),
    );
    return true;
  }
  return (
    target.isContentEditable && document.execCommand("insertText", false, value)
  );
}

export class Engine {
  queue = new Map();
  blocked = 0;
  generation = 0;
  frame = "";
  url = "";
  title = "";
  closed = false;
  paused = false;
  lastHash = "";
  constructor(close) {
    this.stop = close;
    this.end = setTimeout(close, timeout);
  }
  async start({ url, width, height }, launchBrowser = launch) {
    ensure(!this.launching && !this.browser && !this.closed);
    this.origin = new URL(url).origin;
    ensure(this.origin.startsWith("https://") && this.valid(url));
    this.width = width;
    this.height = height;
    ensure(
      Number.isInteger(width) &&
        width >= 320 &&
        width <= 1280 &&
        Number.isInteger(height) &&
        height >= 360 &&
        height <= 900,
    );
    this.launching = launchBrowser();
    this.browser = await this.launching;
    this.launching = null;
    if (this.closed) throw new Error("closed");
    this.browser.once("disconnected", this.stop);
    this.context = await this.browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      locale: "de-DE",
      viewport: { width, height },
      permissions: [],
      ignoreHTTPSErrors: false,
    });
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(1800);
    this.page.on("close", this.stop);
    this.page.on("crash", this.stop);
    this.context.on("page", (p) => {
      if (p !== this.page) {
        this.blocked++;
        void p.close().catch(ignore);
      }
    });
    this.page.on("dialog", (dialog) => {
      this.blocked++;
      void dialog.dismiss().catch(ignore);
    });
    this.page.on("filechooser", () => {
      this.blocked++;
    });
    this.dev = await this.context.newCDPSession(this.page);
    await this.dev.send("Page.enable");
    this.frame = (await this.dev.send("Page.getFrameTree")).frameTree.frame.id;
    this.dev.on("Page.frameNavigated", ({ frame }) => {
      if (frame.parentId) return;
      this.frame = frame.id;
      this.changed(frame.url);
    });
    this.dev.on("Page.navigatedWithinDocument", ({ frameId, url }) => {
      if (frameId === this.frame) this.changed(url);
    });
    this.dev.on("Fetch.requestPaused", (evt) => this.capture(evt));
    await this.dev.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
    });
    this.navigate(url);
  }
  valid(url) {
    try {
      const u = new URL(url);
      return (
        u.protocol === "https:" &&
        u.origin === this.origin &&
        !u.username &&
        !u.password
      );
    } catch {
      return false;
    }
  }
  changed(url) {
    this.generation++;
    this.lastHash = "";
    this.world = null;
    this.url = "";
    if (this.valid(url)) {
      this.url = url.split("#", 1)[0].slice(0, 2048);
      return;
    }
    // A denied top level request can create the engine's own inert error page.
    if (!["about:blank", "chrome-error://chromewebdata/"].includes(url))
      this.stop();
  }
  navigate(url) {
    ensure(this.valid(url) && url.length <= 2048);
    void this.dev.send("Page.navigate", { url }).catch(ignore);
  }
  fail(requestId, document = false) {
    return this.dev
      .send("Fetch.failRequest", {
        requestId,
        errorReason: document ? "Aborted" : "BlockedByClient",
      })
      .catch(ignore);
  }
  capture(evt) {
    try {
      ensure(
        !this.closed &&
          !this.paused &&
          this.queue.size < queueSize &&
          evt.frameId === this.frame,
      );
      const packet = pack(evt, this.origin);
      const id = randomUUID();
      const timer = setTimeout(() => {
        if (this.queue.has(id)) {
          this.blocked++;
          this.reject(id);
        }
      }, requestTTL);
      this.queue.set(id, { requestId: evt.requestId, packet, timer });
      this.interruptFrame?.();
    } catch {
      this.blocked++;
      void this.fail(evt.requestId, evt.resourceType === "Document");
    }
  }
  reject(id) {
    const item = this.queue.get(id);
    if (!item) return;
    this.queue.delete(id);
    clearTimeout(item.timer);
    void this.fail(item.requestId, item.packet.kind === "Document");
  }
  async reply(id, reply) {
    const item = this.queue.get(id);
    ensure(item && !this.paused);
    this.queue.delete(id);
    clearTimeout(item.timer);
    await this.dev.send("Fetch.fulfillRequest", {
      requestId: item.requestId,
      responseCode: reply.status,
      responseHeaders: reply.headers,
      body: reply.body,
    });
  }
  async worldId() {
    if (!this.world) {
      const expected = this.generation;
      const world = await this.dev.send("Page.createIsolatedWorld", {
        frameId: this.frame,
        worldName: "Chatbob",
      });
      ensure(this.generation === expected);
      this.world = world.executionContextId;
    }
    return this.world;
  }
  async inspect(fn, args = []) {
    const result = await this.dev.send("Runtime.callFunctionOn", {
      executionContextId: await this.worldId(),
      functionDeclaration: fn.toString(),
      arguments: args.map((value) => ({ value })),
      returnByValue: true,
    });
    return result.result?.value;
  }
  async action(cmd) {
    if (cmd.action === "pause") {
      this.paused = true;
      for (const id of this.queue.keys()) this.reject(id);
      await this.dev.send("Page.setWebLifecycleState", { state: "frozen" });
      this.lastHash = "";
      return;
    }
    if (cmd.action === "resume") {
      this.paused = false;
      await this.dev.send("Page.setWebLifecycleState", { state: "active" });
      return;
    }
    ensure(!this.paused);
    if (cmd.action === "go") {
      this.navigate(cmd.url);
      return;
    }
    if (["back", "forward"].includes(cmd.action)) {
      const { entries, currentIndex } = await this.dev.send(
        "Page.getNavigationHistory",
      );
      const entry = entries[currentIndex + (cmd.action === "back" ? -1 : 1)];
      if (!entry || !this.valid(entry.url)) return false;
      void this.dev
        .send("Page.navigateToHistoryEntry", { entryId: entry.id })
        .catch(ignore);
      return;
    }
    if (cmd.action === "reload") {
      // Never replay a form submission or bypass the approval queue.
      ensure(this.url);
      this.navigate(this.url);
      return;
    }
    if (!this.url || cmd.generation !== this.generation) return false;
    if (cmd.action === "click" || cmd.action === "hover") {
      ensure(
        cmd.x >= 0 && cmd.y >= 0 && cmd.x < this.width && cmd.y < this.height,
      );
      if (cmd.action === "click") await this.page.mouse.click(cmd.x, cmd.y);
      else await this.page.mouse.move(cmd.x, cmd.y);
    } else if (cmd.action === "scroll") {
      ensure(Number.isInteger(cmd.dy) && Math.abs(cmd.dy) <= 1200);
      await this.page.mouse.move(
        cmd.x ?? this.width / 2,
        cmd.y ?? this.height / 2,
      );
      await this.page.mouse.wheel(0, cmd.dy);
    } else if (cmd.action === "key") {
      ensure(keys.has(cmd.key));
      await this.page.keyboard.press(cmd.key);
    } else if (cmd.action === "insert") {
      ensure(typeof cmd.value === "string" && cmd.value.length <= 4096);
      if (
        !(await this.inspect(insertIntoFocus, [
          cmd.secret,
          cmd.focus,
          cmd.value,
        ]))
      )
        return false;
    } else throw new Error("control");
  }
  async render(generation) {
    const info = await this.inspect(outline);
    if (!info || generation !== this.generation || this.queue.size) return;
    const pic = await this.dev.send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 78,
      optimizeForSpeed: true,
    });
    return { info, pic };
  }
  async display(generation) {
    // A site may initiate navigation while Chromium is capturing the page. Return
    // the prompt immediately. Discard the unfinished frame, including its hash.
    if (this.rendering) return;
    const interrupted = new Promise((resolve) => {
      this.interruptFrame = () => resolve(undefined);
    });
    this.rendering = true;
    const drawing = this.render(generation)
      .catch(() => {
        this.world = null;
      })
      .finally(() => {
        this.rendering = false;
      });
    try {
      return await Promise.race([drawing, interrupted]);
    } finally {
      this.interruptFrame = null;
    }
  }
  async screen(cmd) {
    if (cmd.action !== "screen" && !this.paused)
      await delay(cmd.action === "go" ? 65 : 100);
    const state = {
      generation: this.generation,
      blocked: this.blocked,
      url: this.url,
    };
    // Chromium may defer rendering until a document or its blocking stylesheet
    // arrives. Return the approval first so capture cannot wait on the user.
    if (this.url && !this.paused && this.queue.size === 0) {
      const generation = this.generation;
      const capture = await this.display(generation);
      if (capture && generation === this.generation && !this.queue.size) {
        const { info, pic } = capture;
        const hash = createHash("sha256").update(pic.data).digest("hex");
        if (hash !== this.lastHash || cmd.fresh) state.image = pic.data;
        this.lastHash = hash;
        state.view = {
          ...info,
          visible: info.visible.map((v) => ({ ...v, label: clean(v.label) })),
        };
      }
    }
    if (state.generation !== this.generation) {
      delete state.view;
      delete state.image;
      state.generation = this.generation;
      state.url = this.url;
    }
    state.requests = [...this.queue.entries()].map(([id, item]) => ({
      id,
      ...(!cmd.known?.includes(id) ? { packet: item.packet } : {}),
    }));
    return state;
  }
  async handle(cmd) {
    ensure(cmd && typeof cmd.action === "string" && !this.closed);
    if (cmd.action === "start") {
      await this.start(cmd);
      return this.screen(cmd);
    }
    ensure(this.browser);
    if (cmd.action === "inspect") {
      const item = this.queue.get(cmd.id);
      return item ? { packet: item.packet } : {};
    }
    if (cmd.action === "reject") {
      this.reject(cmd.id);
      return {};
    }
    if (cmd.action === "reply") {
      await this.reply(cmd.id, cmd.reply);
      return {};
    }
    if (cmd.action !== "screen" && (await this.action(cmd)) === false)
      return { ...(await this.screen(cmd)), stale: true };
    return this.screen(cmd);
  }
  async close() {
    this.closed = true;
    clearTimeout(this.end);
    for (const item of this.queue.values()) clearTimeout(item.timer);
    this.queue.clear();
    // A disconnected socket can race startup. Keep the worker slot until even
    // a late launch has actually shut down, with no page or context created.
    const browser = this.browser ?? (await this.launching?.catch(ignore));
    await browser?.close().catch(ignore);
  }
}

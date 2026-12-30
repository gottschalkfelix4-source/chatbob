// Deterministic races that are hard to time in a real Chromium session.
// Run with node --test tests/browser_worker.test.mjs after npm ci.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Engine } from "../deploy/browser_engine.mjs";

const origin = "https://museum.example";

function renderer(t) {
  const calls = [];
  const engine = new Engine(() => {});
  t.after(() => engine.close());
  engine.frame = "frame";
  engine.origin = origin;
  engine.changed(origin + "/");
  engine.dev = {
    async send(method, data) {
      calls.push({ method, data });
      return {};
    },
  };
  return { engine, calls };
}

function request(resourceType = "Document") {
  return {
    requestId: "id",
    frameId: "frame",
    resourceType,
    request: { url: origin + "/account", method: "GET", headers: {} },
  };
}

test(
  "closing during launch reserves the slot until the process exits",
  { timeout: 2000 },
  async () => {
    const engine = new Engine(() => {});
    const pending = Promise.withResolvers();
    const exiting = Promise.withResolvers();
    const events = [];
    const opening = engine.start(
      { url: origin + "/", width: 800, height: 600 },
      () => pending.promise,
    );
    const cancelled = assert.rejects(opening, /closed/);
    const released = engine.close().then(() => events.push("released"));
    await setImmediate();
    assert.deepEqual(events, []);
    pending.resolve({
      async close() {
        events.push("closing");
        await exiting.promise;
      },
    });
    await setImmediate();
    assert.deepEqual(events, ["closing"]);
    exiting.resolve();
    await Promise.all([cancelled, released]);
    assert.deepEqual(events, ["closing", "released"]);
  },
);

test(
  "a failed launch frees its slot without exposing a page",
  { timeout: 2000 },
  async () => {
    const engine = new Engine(() => {});
    const pending = Promise.withResolvers();
    const opening = engine.start(
      { url: origin + "/", width: 800, height: 600 },
      () => pending.promise,
    );
    const failed = assert.rejects(opening, /launch failed/);
    const released = engine.close();
    pending.reject(new Error("launch failed"));
    await Promise.all([failed, released]);
    assert.equal(engine.closed, true);
    assert.equal(engine.page, undefined);
  },
);

test(
  "a request arriving during a screenshot promptly interrupts the wait and discards the old pixels",
  { timeout: 2000 },
  async (t) => {
    const { engine, calls } = renderer(t);
    const old = Promise.withResolvers();
    let renders = 0;
    engine.render = () => {
      renders++;
      return old.promise;
    };
    const display = engine.screen({ action: "screen" });
    engine.capture(request());
    const frame = await display;
    assert.equal(frame.requests.length, 1);
    assert.equal(frame.image, undefined);
    engine.reject(frame.requests[0].id);
    assert.deepEqual(calls, [
      {
        method: "Fetch.failRequest",
        data: { requestId: "id", errorReason: "Aborted" },
      },
    ]);
    assert.equal((await engine.screen({ action: "screen" })).image, undefined);
    assert.equal(renders, 1);
    old.resolve({ pic: { data: "old" }, info: { visible: [] } });
    await setImmediate();
    engine.render = async () => ({
      pic: { data: "new" },
      info: { visible: [] },
    });
    const fresh = await engine.screen({ action: "screen" });
    assert.equal(fresh.image, "new");
    assert.equal((await engine.screen({ action: "screen" })).image, undefined);
    assert.equal(
      (await engine.screen({ action: "screen", fresh: true })).image,
      "new",
    );
  },
);

test("navigation invalidates outstanding screenshots and focus worlds", async (t) => {
  const { engine } = renderer(t);
  const old = Promise.withResolvers();
  engine.render = () => old.promise;
  const display = engine.screen({ action: "screen" });
  engine.changed(origin + "/new");
  old.resolve({ pic: { data: "previous" }, info: { visible: [] } });
  const frame = await display;
  assert.equal(frame.url, origin + "/new");
  assert.equal(frame.view, undefined);
  assert.equal(frame.image, undefined);
  const creating = Promise.withResolvers();
  engine.dev.send = () => creating.promise;
  const pending = engine.worldId();
  engine.changed(origin + "/elsewhere");
  creating.resolve({ executionContextId: 7 });
  await assert.rejects(pending);
  assert.equal(engine.world, null);
  assert.equal(
    await engine.action({
      action: "insert",
      generation: frame.generation,
      value: "hello",
    }),
    false,
  );
});

test("denied requests cannot create offers or change the allowed site", async (t) => {
  const { engine, calls } = renderer(t);
  for (const change of [
    { url: "blob:" + origin + "/test" },
    { url: "https://other.example/" },
    { url: "http://museum.example/" },
    { url: "https://user@museum.example/" },
    { method: "PUT" },
    { headers: { origin: "https://other.example" } },
    { method: "POST", hasPostData: true, postDataEntries: [{}] },
  ]) {
    const event = request();
    Object.assign(event.request, change);
    engine.capture(event);
  }
  engine.capture({ ...request(), frameId: "child" });
  engine.capture(request("Media"));
  engine.paused = true;
  engine.capture(request());
  assert.equal(engine.queue.size, 0);
  assert.equal(calls.length, 10);
  assert.equal(engine.blocked, 10);
  assert.ok(calls.every((c) => c.method === "Fetch.failRequest"));
});

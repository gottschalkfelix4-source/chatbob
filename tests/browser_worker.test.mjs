// Network isolation and races that are hard to time in a real Chromium session.
// Run with node --test tests/browser_worker.test.mjs after npm ci.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Engine } from "../deploy/browser_engine.mjs";
import { isolatedNetwork } from "../deploy/browser_network.mjs";

const origin = "https://museum.example";

function network(names = ["bonding_masters", "lo", "tunl0"], changes = {}) {
  const files = {
    "/sys/class/net/lo/type": "772\n",
    "/sys/class/net/bonding_masters": "\n",
    "/sys/class/net/tunl0/type": "768\n",
    "/sys/class/net/tunl0/flags": "0x80\n",
    "/sys/class/net/tunl0/iflink": "0\n",
    "/sys/class/net/tunl0/operstate": "down\n",
    "/proc/net/route": "Iface\tDestination\tGateway\n",
    "/proc/net/ipv6_route": "0000 00 0000 lo\n0000 00 0000 lo\n",
    "/proc/net/if_inet6": "0001 01 80 10 80 lo\n",
    ...changes,
  };
  return {
    readdirSync: () => names,
    lstatSync: () => ({ isFile: () => true }),
    realpathSync: (file) =>
      file.replace("/sys/class/", "/sys/devices/virtual/"),
    readFileSync(file) {
      if (!(file in files)) throw new Error("Missing file");
      return files[file];
    },
  };
}

test("accepts only loopback and inert kernel entries in a netless namespace", () => {
  for (const names of [
    ["lo"],
    ["lo", "bonding_masters"],
    ["tunl0", "lo"],
    undefined,
  ])
    assert.equal(isolatedNetwork(network(names)), true);
});

test("a control file or fallback tunnel cannot hide a network device", () => {
  for (const names of [
    [],
    ["tunl0"],
    ["lo", "eth0"],
    ["lo", "tun0"],
    ["lo", "tunl0", "eth0"],
  ])
    assert.equal(isolatedNetwork(network(names)), false);
  const fake = network();
  fake.lstatSync = () => ({ isFile: () => false });
  assert.equal(isolatedNetwork(fake), false);
  const redirected = network();
  redirected.realpathSync = () => "/sys/devices/other";
  assert.equal(isolatedNetwork(redirected), false);
});

test("refuses an active, linked, misidentified or routed fallback device", () => {
  for (const [file, value] of Object.entries({
    "/sys/class/net/lo/type": "1",
    "/sys/class/net/bonding_masters": "bond0",
    "/sys/class/net/tunl0/type": "1",
    "/sys/class/net/tunl0/iflink": "2",
    "/sys/class/net/tunl0/flags": "0x81",
    "/sys/class/net/tunl0/operstate": "up",
    "/proc/net/route": "Iface Destination Gateway\ntunl0 0 0",
    "/proc/net/ipv6_route": "0000 00 0000 tunl0",
    "/proc/net/if_inet6": "0001 02 80 10 80 tunl0",
  }))
    assert.equal(
      isolatedNetwork(network(undefined, { [file]: value })),
      false,
      file,
    );
  const unreadable = network();
  unreadable.readFileSync = () => {
    throw new Error("EACCES");
  };
  assert.throws(() => isolatedNetwork(unreadable), /EACCES/);
});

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

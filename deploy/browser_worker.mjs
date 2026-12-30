// Unix socket only. One connection owns one process and expires with it.
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import { Engine, launch } from "./browser_engine.mjs";
import { isolatedNetwork } from "./browser_network.mjs";

const path = "/browser-bridge/chromium.sock";
const maxFrame = 5 * 1024 * 1024;
const maxClients = 3;
const clients = new Set();
const capacity = new EventEmitter();
let stopping = false;
const quiet = () => {};
process.umask(0o077);
function restricted() {
  if (process.getuid() !== 10001 || !isolatedNetwork()) return false;
  const state = fs.readFileSync("/proc/self/status", "utf8");
  return (
    /^CapEff:\s*0+$/m.test(state) &&
    /^NoNewPrivs:\s*1$/m.test(state) &&
    /^Seccomp:\s*2$/m.test(state)
  );
}

function accept(socket) {
  socket.on("error", quiet);
  socket.setTimeout(45_000, () => socket.destroy());
  let engine;
  let received = "";
  let busy = false;
  const close = () => socket.destroy();
  socket.once("close", () => {
    if (engine)
      void engine.close().finally(() => {
        clients.delete(engine);
        capacity.emit("released");
      });
  });
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    if (busy || (received += chunk).length > maxFrame) return close();
    if (!received.includes("\n")) return;
    if (received.indexOf("\n") !== received.length - 1) return close();
    const raw = received;
    received = "";
    busy = true;
    async function run() {
      const cmd = JSON.parse(raw);
      if (!engine) {
        if (cmd.action === "ping") return { ready: true };
        if (cmd.action !== "start") throw new Error();
        // The app releases its slot as soon as the old socket closes. Wait for
        // Chromium to finish closing before admitting a replacement process.
        if (clients.size >= maxClients)
          await once(capacity, "released", {
            signal: AbortSignal.timeout(1500),
          }).catch(quiet);
        if (stopping || socket.destroyed) throw new Error();
        if (clients.size >= maxClients) return { full: true };
        engine = new Engine(close);
        clients.add(engine);
      }
      return engine.handle(cmd);
    }
    void run()
      .then((result) => {
        const data = JSON.stringify(result);
        if (data.length > maxFrame) return close();
        busy = false;
        if (!socket.destroyed) socket.write(data + "\n");
      })
      .catch(close);
  });
}

async function deniesInternetSockets() {
  return new Promise((resolve) => {
    const probe = net.createConnection({ host: "127.0.0.1", port: 1 });
    probe.once("connect", () => {
      probe.destroy();
      resolve(false);
    });
    probe.once("error", (error) =>
      resolve(["EPERM", "EACCES"].includes(error.code)),
    );
  });
}

async function start() {
  if (!restricted() || !(await deniesInternetSockets())) throw new Error();
  // Verify a sandboxed renderer, not just the presence of the socket.
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(
      "<title>Chatbob</title><script>window.ready=true</script>",
    );
    if (
      !(await page.evaluate(() => window.ready)) ||
      !(await page.screenshot()).length
    )
      throw new Error();
  } finally {
    await browser.close();
  }
  if (process.argv[2] === "check") {
    console.log("Sandboxed Chromium is ready.");
    return;
  }
  if (fs.existsSync(path)) {
    if (!fs.lstatSync(path).isSocket()) throw new Error();
    fs.unlinkSync(path);
  }
  const server = net.createServer(accept);
  server.listen(path, () => fs.chmodSync(path, 0o600));
  const stop = () => {
    stopping = true;
    server.close();
    for (const c of clients) c.stop();
    setTimeout(() => process.exit(0), 4500).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
if (process.argv[2] === "health") {
  const s = net.createConnection(path);
  s.setTimeout(2000, () => process.exit(1));
  s.once("error", () => process.exit(1));
  s.once("data", (chunk) =>
    process.exit(chunk.toString() === '{"ready":true}\n' ? 0 : 1),
  );
  s.write('{"action":"ping"}\n');
} else {
  // Worker logs must never contain a DevTools exception, page content or a URL.
  process.on("uncaughtException", () => process.exit(1));
  process.on("unhandledRejection", () => process.exit(1));
  void start().catch(() => {
    console.error(
      "Browser unavailable. Check network isolation, Chromium sandbox and socket permissions.",
    );
    process.exit(1);
  });
}

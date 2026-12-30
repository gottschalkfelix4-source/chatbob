// Real task service worker, mailbox and Web Push messages with no external accounts.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:18571";
// The headless shell denies notifications even when the disposable context
// grants the permission. Use full headless Chromium without native OS notices.
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--disable-features=NativeNotifications"],
});
const context = await browser.newContext({ locale: "de-DE" });
const tab = await context.newPage();
const local = "/local-channel-fixture";
const channels = "/task-channels";
async function request(
  path,
  data,
  method = data ? "POST" : "GET",
  expected = 200,
) {
  const res = await context.request.fetch(origin + "/api" + path, {
    method,
    headers: { "X-Chatbob": "1" },
    data,
  });
  assert.equal(res.status(), expected, path + " returned " + res.status());
  return res.json();
}
async function until(predicate, step) {
  for (let i = 0; i < 42; i++) {
    const result = await predicate();
    if (result) return result;
    await delay(250);
  }
  throw new Error("Timeout at " + step);
}
async function run(channel, destination) {
  const task = {
    title: "Privater Inhalt " + channel,
    schedule: {
      start: new Date(Date.now() + 3600_000).toISOString().slice(0, 16),
      zone: "UTC",
      channel,
      destination,
    },
  };
  const proposal = await request("/tasks/preview", task);
  const created = await request(
    "/tasks/new",
    { ...task, preview: proposal.preview },
    "PUT",
  );
  const path = "/tasks/" + created.id + "/now";
  await request(path, { rev: created.rev }, "POST", 428);
  await request(path, { rev: created.rev, confirm: true });
  return created.id;
}
async function status(id, state) {
  const task = (await request("/tasks")).find((row) => row.id === id);
  return task?.runs[0]?.delivery?.state === state;
}
try {
  await request("/login", {
    email: "channels@example.test",
    password: "Synthetic channels 445!",
  });
  const config = await request(channels);
  assert(config.email && config.push);
  const challenge = { revision: config.revision, consent: true };
  const inbox = () => request(local + "/inbox");
  assert.equal((await inbox()).length, 0);
  const mail = await request(channels + "/challenge", {
    ...challenge,
    kind: "email",
  });
  const code = await until(
    async () => (await inbox())[0]?.match(/\b\d{8}\b/)?.[0],
    "SMTP verification",
  );
  await request(channels + "/verify", { id: mail.id, proof: code });
  const mailJob = await run("email", mail.id);
  await until(
    async () =>
      (await status(mailJob, "submitted")) && (await inbox()).length === 2,
    "SMTP reminder",
  );
  const letters = await inbox();
  assert(
    letters.some((t) => t.includes("neue Benachrichtigung")) &&
      letters.every((t) => !t.includes("Privater Inhalt")),
  );
  console.log(
    "Mailpit accepted exactly one verification and one neutral SMTP reminder.",
  );
  await context.grantPermissions(["notifications"], { origin });
  const cdp = await context.newCDPSession(tab);
  let registrationId;
  const workerErrors = [];
  cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    const row = registrations.find(
      (r) => r.scopeURL === origin + "/" && !r.isDeleted,
    );
    if (row) registrationId = row.registrationId;
  });
  cdp.on("ServiceWorker.workerErrorReported", ({ errorMessage }) =>
    workerErrors.push(errorMessage.lineNumber),
  );
  await cdp.send("ServiceWorker.enable");
  await tab.goto(origin + "/");
  const online = await tab.evaluate(async () => {
    await navigator.serviceWorker.register("/task-worker.js");
    const reg = await navigator.serviceWorker.ready;
    return reg.active.scriptURL;
  });
  assert.equal(online, origin + "/task-worker.js");
  await until(() => registrationId, "service worker");
  const notices = () =>
    tab.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return (await reg.getNotifications()).map((n) => ({
        title: n.title,
        body: n.body,
        tag: n.tag,
      }));
    });
  const inject = async (message) =>
    cdp.send("ServiceWorker.deliverPushMessage", {
      origin,
      registrationId,
      data: JSON.stringify(message),
    });
  async function transport(purpose) {
    const message = await until(
      () => request(local + "/next", {}),
      "push subscriber " + purpose,
    );
    assert(message.purpose === purpose);
    await inject(message);
    return message;
  }
  const push = await request(channels + "/challenge", {
    ...challenge,
    kind: "push",
    subscription: await request(local + "/device"),
  });
  await transport("verify");
  await until(
    async () =>
      (await request(channels)).items.some(
        (i) => i.kind === "push" && i.verified,
      ),
    "Web Push pairing",
  );
  await until(
    async () => (await notices()).length === 1,
    "confirmation visible",
  );
  const job = await run("push", push.id);
  const payload = await transport("notify");
  await until(() => status(job, "delivered"), "browser receipt");
  await inject(payload);
  await delay(500);
  const list = await notices();
  assert.equal(list.length, 2);
  assert(
    list.every(
      (n) => n.title === "Chatbob" && !n.body.includes("Privater Inhalt"),
    ),
  );
  console.log(
    "TLS Web Push, signed sender, neutral payload, Chromium service worker, permission, display, receipt and replay checked.",
  );
  const out = await request("/logout", {});
  await tab.evaluate(async (display) => {
    const reg = await navigator.serviceWorker.ready;
    reg.active.postMessage({ type: "chatbob:signout", display });
  }, out.display);
  await until(async () => !(await notices()).length, "cleanup");
  await inject(payload);
  await delay(350);
  assert.equal((await notices()).length, 0);
  assert.deepEqual(workerErrors, []);
  console.log(
    "Notifications removed on sign-out. No old push was shown after sign-out.",
  );
} finally {
  await context.close();
  await browser.close();
}

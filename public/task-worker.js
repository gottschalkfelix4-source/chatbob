/* No application cache. All authorization checks run against the current session. */
const base = new URL("./", self.location.href);
async function request(path, body) {
  try {
    const reply = await fetch(new URL("api/task-channels" + path, base), {
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (reply.ok) return await reply.json();
  } catch {
    // When the session cannot be checked, withhold the notification.
  }
}

async function stillConnected(channel) {
  const result = await request("");
  return result?.items?.some(
    (item) =>
      item.id === channel &&
      item.kind === "push" &&
      item.verified &&
      item.usable,
  );
}

async function dismiss(display, tag) {
  if (typeof display !== "string" || !/^[a-f0-9]{64}$/.test(display)) return;
  const items = await self.registration.getNotifications(tag ? { tag } : {});
  for (const note of items) {
    if (
      note.data?.instance === self.registration.scope &&
      note.data.display === display &&
      (!tag || note.tag === tag)
    )
      note.close();
  }
}

self.addEventListener("message", (event) => {
  if (
    event.data?.type === "chatbob:signout" &&
    event.source?.url?.startsWith(base.href)
  ) {
    event.waitUntil(dismiss(event.data.display));
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  event.waitUntil(
    (async () => {
      const { id, proof, purpose } = event.data.json();
      if (
        typeof id !== "string" ||
        typeof proof !== "string" ||
        !["verify", "notify"].includes(purpose)
      )
        return;
      const test = purpose === "verify";
      const permitted = await request(test ? "/verify" : "/push/permit", {
        id,
        proof,
      });
      if (!permitted?.ok || !permitted.display || !permitted.channel) return;
      // The permit response may finish after a sign-out or a new login.
      if (!(await stillConnected(permitted.channel))) return;
      const en = self.navigator.language.toLowerCase().startsWith("en");
      const tag = "chatbob-" + id;
      const data = {
        instance: self.registration.scope,
        display: permitted.display,
        channel: permitted.channel,
      };
      await self.registration.showNotification("Chatbob", {
        body: test
          ? en
            ? "Browser linked."
            : "Browser verbunden."
          : en
            ? "New notification."
            : "Neue Benachrichtigung.",
        tag,
        data,
        icon: new URL("bob.svg", base).href,
      });
      // A sign-out may occur while the OS is still opening the notification.
      const current = test
        ? await stillConnected(data.channel)
        : (await request("/push/shown", { id, proof }))?.ok;
      if (!current) await dismiss(data.display, tag);
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data;
  if (data?.instance !== self.registration.scope || !data.channel) return;
  event.waitUntil(
    (async () => {
      if (await stillConnected(data.channel)) {
        await self.clients.openWindow(new URL("#notifications", base).href);
      }
    })(),
  );
});

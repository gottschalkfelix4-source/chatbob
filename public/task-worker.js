/* No fetch handler and no application cache. All authorization checks run against the current session. */
const base = new URL("./", self.location.href);
async function authorize(path, body) {
  const reply = await fetch(new URL("api/task-channels/" + path, base), {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return reply.ok;
}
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
      if (!(await authorize(test ? "verify" : "push/permit", { id, proof })))
        return;
      const en = self.navigator.language.toLowerCase().startsWith("en");
      await self.registration.showNotification("Chatbob", {
        body: test
          ? en
            ? "Browser linked."
            : "Browser verbunden."
          : en
            ? "New notification."
            : "Neue Benachrichtigung.",
        tag: "chatbob-" + id,
        icon: new URL("bob.svg", base).href,
      });
      if (!test) await authorize("push/shown", { id, proof });
    })(),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.openWindow(new URL("#notifications", base).href),
  );
});

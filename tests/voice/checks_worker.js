// Prepended only by checks_ui.mjs. Production handler, real worker & cookies,
// no OS banners, FCM, browser push credentials or notification permissions.
(() => {
  const notes = [];
  let paused, release, showing;
  const keep = (tag, data, foreign = false) => {
    const note = {
      tag,
      data,
      foreign,
      closed: false,
      close() {
        this.closed = true;
      },
    };
    notes.push(note);
  };
  Object.defineProperties(self.registration, {
    showNotification: {
      value: async (title, opts) => {
        if (
          title !== "Chatbob" ||
          ![
            "Browser verbunden.",
            "Neue Benachrichtigung.",
            "Browser linked.",
            "New notification.",
          ].includes(opts.body)
        )
          throw new Error("Personal content in a notification");
        if (!notes.length) {
          // Same display marker in an unrelated Chatbob instance and a separate
          // session at the same origin. Logout must not close either of them.
          keep(
            "other-instance",
            { ...opts.data, instance: self.registration.scope + "else/" },
            true,
          );
          keep(
            "other-session",
            { ...opts.data, display: "a".repeat(64) },
            true,
          );
        }
        if (paused) {
          // Simulate an OS banner that opens after logout already finished.
          const signal = paused;
          paused = undefined;
          await new Promise((resolve) => {
            release = resolve;
            signal();
          });
        }
        keep(opts.tag, opts.data);
      },
    },
    getNotifications: {
      value: async ({ tag } = {}) =>
        notes.filter((n) => !n.closed && (!tag || tag === n.tag)),
    },
  });
  self.addEventListener("message", (ev) => {
    if (ev.data?.type !== "checks") return;
    ev.waitUntil(
      (async () => {
        try {
          const data = ev.data.payload;
          if (data?.step === "release") {
            release();
            await showing;
          } else if (data) {
            const opened =
              data.step === "defer"
                ? new Promise((resolve) => {
                    paused = resolve;
                  })
                : undefined;
            const waits = [];
            const push = new Event("push");
            Object.defineProperties(push, {
              data: { value: { json: () => data.notice || data } },
              waitUntil: { value: (p) => waits.push(p) },
            });
            self.dispatchEvent(push);
            if (opened) {
              showing = Promise.all(waits);
              ev.waitUntil(showing);
              await opened;
            } else await Promise.all(waits);
          }
          ev.ports[0].postMessage({
            active: notes.filter((n) => !n.foreign && !n.closed).length,
            closed: notes.filter((n) => !n.foreign && n.closed).length,
            others: notes.filter((n) => n.foreign && !n.closed).length,
            count: notes.length,
          });
        } catch (error) {
          ev.ports[0].postMessage({ error: String(error) });
        }
      })(),
    );
  });
})();

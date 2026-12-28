import { test, expect, type Page } from "@playwright/test";
import { login, shot } from "./session";

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function setup(p: Page) {
  const calls: string[] = [];
  p.on("request", (req) => {
    const url = new URL(req.url());
    if (
      url.hostname !== "127.0.0.1" ||
      (req.method() === "POST" &&
        /\/api\/(imports|plan|voice|send|media|files|tools)/.test(url.pathname))
    )
      calls.push(url.pathname);
  });
  await p.route("**/*", (r) =>
    new URL(r.request().url()).hostname === "127.0.0.1"
      ? r.continue()
      : r.abort(),
  );
  await login(p);
  if (await button(p, "Navigation öffnen").isVisible())
    await button(p, "Navigation öffnen").click();
  await p.getByRole("button", { name: /Profil und Einstellungen/ }).click();
  await p.getByRole("menuitem", { name: "Einstellungen", exact: true }).click();
  await button(p, "Datenschutz").click();
  await button(p, "Chats und Vorlagen importieren").click();
  return calls;
}
function sample(name: string, unsafe = false) {
  return [
    {
      title: name,
      current_node: "first",
      mapping: {
        root: {
          parent: null,
          message: {
            author: { role: "system" },
            content: { content_type: "text", parts: ["Ausgeschlossene Notiz"] },
          },
        },
        a: {
          parent: "root",
          message: {
            author: { role: "user" },
            content: {
              content_type: "text",
              parts: ["Welche Unterlagen fehlen noch?"],
            },
          },
        },
        first: {
          parent: "a",
          message: {
            author: { role: "assistant" },
            content: {
              content_type: "text",
              parts: [
                "Uns fehlt noch die Kostenübersicht." +
                  (unsafe
                    ? ' ![Bild](https://example.invalid/blocked.png) <img src="/fake.png">'
                    : ""),
              ],
            },
          },
        },
        second: {
          parent: "a",
          message: {
            author: { role: "assistant" },
            content: {
              content_type: "text",
              parts: ["Bitte ergänze die Reisekosten."],
            },
          },
        },
      },
    },
    {
      chat: {
        title: "Terminnotizen",
        messages: [{ role: "user", content: "Formuliere die Einladung." }],
      },
    },
    {
      command: "/draft",
      title: "Kurze Einladung",
      content: "Formuliere eine Einladung für {{Anlass}}.",
    },
  ];
}
async function preview(p: Page, source: unknown) {
  await p
    .locator('.importDialog input[type="file"]')
    .setInputFiles({
      name: "chats.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(source)),
    });
  await button(p, "Vorschau öffnen").click();
}

test("Import preview is inert and private, keeps the selected branch, and prevents duplicate writes", async ({
  page: p,
}) => {
  const calls = await setup(p);
  const name = "Planung Herbst",
    data = sample(name, true);
  await preview(p, data);
  const wizard = p.getByRole("dialog");
  await expect(wizard).toContainText("Private Vorschau");
  await expect(wizard).not.toContainText("Ausgeschlossene Notiz");
  await expect(wizard.locator(".importText img")).toHaveCount(0);
  await expect(button(p, "0 privat übernehmen")).toBeDisabled();
  await expect(
    wizard.getByRole("checkbox", { name: "Nur lokale Modelle zulassen" }),
  ).toBeChecked();
  await expect(
    wizard.getByRole("checkbox", { name: /als KI-Kontext/ }),
  ).not.toBeChecked();
  expect(calls).toEqual(["/api/imports/preview"]);
  await wizard.getByRole("checkbox", { name }).check();
  await button(p, "1 privat übernehmen").click();
  await expect(wizard).toContainText("1 von 1 privat übernommen");
  await expect(wizard).toContainText("2 nicht ausgewählt");
  const download = p.waitForEvent("download");
  await button(p, "Bericht speichern").click();
  expect((await download).suggestedFilename()).toBe("Chatbob-Import.json");
  await button(p, "Chat öffnen · " + name).click();
  await expect(p.locator(".reply")).toContainText(
    "Uns fehlt noch die Kostenübersicht.",
  );
  await expect(p.locator(".reply")).not.toContainText("Reisekosten");
  await expect(
    p.locator('.reply img[src*="blocked"], .reply img[src*="fake"]'),
  ).toHaveCount(0);
  await button(p, "Nächster Zweig").click();
  await expect(p.locator(".reply")).toContainText(
    "Bitte ergänze die Reisekosten.",
  );
  expect(calls).toEqual(["/api/imports/preview", "/api/imports/apply"]);
  await p.getByRole("button", { name: /Profil und Einstellungen/ }).click();
  await p.getByRole("menuitem", { name: "Einstellungen", exact: true }).click();
  await button(p, "Datenschutz").click();
  await button(p, "Chats und Vorlagen importieren").click();
  await preview(p, data);
  await expect(wizard.getByRole("checkbox", { name })).toBeDisabled();
  await expect(wizard).toContainText("Bereits importiert");
  await button(p, "Abbrechen").click();
  expect(calls).toEqual([
    "/api/imports/preview",
    "/api/imports/apply",
    "/api/imports/preview",
  ]);
});

for (const mobile of [false, true])
  test(
    "Import review before cancellation " + (mobile ? "mobile" : "desktop"),
    async ({ page: p }) => {
      if (mobile) await p.setViewportSize({ width: 390, height: 844 });
      const calls = await setup(p);
      const name = "Projektbesprechung";
      await preview(p, sample(name));
      const wizard = p.getByRole("dialog");
      await wizard.getByRole("checkbox", { name }).check();
      await expect(wizard).toContainText("Aktiver Zweig");
      expect(
        await wizard.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThan(2);
      if (process.env.CHATBOB_MEDIA_SCREENSHOTS === "1")
        await shot(p, "import");
      await wizard.getByRole("searchbox").fill("Einladung");
      await expect(wizard).toContainText(
        "Formuliere eine Einladung für {{Anlass}}.",
      );
      await button(p, "Treffer auswählen").click();
      await expect(button(p, "2 privat übernehmen")).toBeEnabled();
      await button(p, "Auswahl leeren").click();
      await expect(button(p, "0 privat übernehmen")).toBeDisabled();
      await button(p, "Abbrechen").click();
      await expect(wizard).toHaveCount(0);
      expect(calls).toEqual(["/api/imports/preview"]);
    },
  );

test("Unrecognized imports can be corrected without creating anything", async ({
  page: p,
}) => {
  const calls = await setup(p);
  await preview(p, [{ foo: "bar" }]);
  await expect(p.getByRole("alert")).toContainText("Keine lesbaren Chats");
  await preview(p, sample("Neuer Versuch"));
  await expect(p.getByRole("dialog")).toContainText("Private Vorschau");
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect(calls).toEqual(["/api/imports/preview", "/api/imports/preview"]);
});

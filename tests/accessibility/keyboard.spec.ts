import { test, expect } from "@playwright/test";
import { login } from "../ui/support";
import { isolate, audit, button, composer } from "./support";

test("T26 · Tastatur · Hauptinhalt, Hilfe, Modalrückkehr und Menü", async ({
  page: p,
}) => {
  await isolate(p);
  await p.route("**/api/boot", async (route) => {
    const response = await route.fetch(),
      json = await response.json();
    if (json.user) json.user.prefs.ctrlEnter = true;
    await route.fulfill({ response, json });
  });
  await login(p);
  const keys = (k: string) => p.keyboard.press(k);
  await p.locator(".wordmark").focus();
  await keys("Shift+Tab");
  await expect(button(p, "Zum Hauptinhalt")).toBeFocused();
  await expect(button(p, "Zum Hauptinhalt")).toBeInViewport();
  await keys("Enter");
  await expect(p.getByRole("main")).toBeFocused();
  await keys("Shift+Escape");
  await expect(composer(p)).toBeFocused();
  const inputStyle = await p
    .locator(".composer")
    .evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(inputStyle).not.toBe("none");
  await composer(p).fill("Im Entwurf");
  await keys("Control+/");
  const help = p.getByRole("dialog", { name: "Tastenkürzel" });
  await expect(help).toBeVisible();
  await expect(
    help.locator("dt", { hasText: "Nachricht senden" }).locator(".."),
  ).toContainText("Strg + Enter");
  await keys("Control+Shift+o");
  await expect(help).toBeVisible();
  await keys("Control+k");
  await expect(help).toBeVisible();
  await audit(p, "Tastenkürzel");
  await keys("Escape");
  await expect(composer(p)).toBeFocused();
  await expect(composer(p)).toHaveValue("Im Entwurf");
  await composer(p).fill("");
  await keys("Control+k");
  await expect(p.getByRole("dialog")).toBeVisible();
  await keys("Escape");
  await expect(composer(p)).toBeFocused();
  await p.locator(".profile").press("Enter");
  await p.getByRole("menuitem", { name: "Tastenkürzel" }).press("Enter");
  await expect(help).toBeVisible();
  await keys("Escape");
  await expect(p.locator(".profile")).toBeFocused();
  await p
    .locator(".navlinks")
    .getByRole("button", { name: "Aufgaben" })
    .press("Enter");
  await expect(p.getByRole("main")).toBeFocused();
  await expect(p.locator(".sidebar [aria-current=page]")).toHaveAccessibleName(
    "Aufgaben",
  );
  await expect(p.locator(".pagebar h1")).toHaveText("Aufgaben");
});

test("T26 · Screenreader · Zusammenfassung, keine Token, Offline und reduzierte Bewegung", async ({
  page: p,
}) => {
  await isolate(p);
  await p.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await login(p, "Max");
  await p.locator(".profile").press("Enter");
  await p.getByRole("menuitem", { name: "Einstellungen" }).press("Enter");
  await expect(
    p.getByRole("combobox", { name: "Darstellung", exact: true }),
  ).toBeVisible();
  await expect(p.getByRole("main")).toBeFocused();
  await p
    .getByRole("combobox", { name: "Darstellung", exact: true })
    .selectOption("dark");
  await p.locator("form .primary").press("Enter");
  await expect(p.locator("html")).toHaveAttribute("data-theme", "dark");
  await button(p, "Neuer Chat").press("Enter");
  await p.evaluate(() => {
    const messages: string[] = [];
    (window as any).announcements = messages;
    new MutationObserver((list) => {
      for (const row of list) {
        const node =
          row.target.nodeType === Node.ELEMENT_NODE
            ? (row.target as HTMLElement)
            : row.target.parentElement;
        const live = node?.closest(
          '[role="status"],[role="alert"],[aria-live="polite"]',
        );
        if (live?.textContent && messages.at(-1) !== live.textContent)
          messages.push(live.textContent);
      }
    }).observe(document.body, {
      subtree: true,
      characterData: true,
      childList: true,
    });
  });
  await composer(p).fill("eine lange Liste");
  await composer(p).press("Enter");
  await expect(p.locator(".reply .prose")).toContainText("Abschnitt 2.");
  await expect(p.locator(".answerActivity")).toBeVisible();
  const moving = await p
    .locator(".answerActivity")
    .evaluate(
      (el) =>
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.playState === "running").length,
    );
  expect(moving).toBe(0);
  await expect(p.locator(".reply .prose")).toContainText("Abschnitt 119.", {
    timeout: 20000,
  });
  await expect(p.locator(".workspaceNotice")).toHaveText("Antwort fertig.");
  const messages = await p.evaluate<string[]>(
    () => (window as any).announcements,
  );
  expect(messages.filter((m) => m === "Antwort fertig.")).toHaveLength(1);
  expect(messages.join(" ")).not.toContain("Abschnitt");
  await p.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(p.locator(".workspaceOffline")).toContainText("Offline");
  await audit(p, "Offline · dunkel");
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(p.locator(".workspaceNotice")).toContainText("wieder online");
});

test("T26 · Navigation · langsamer und gesperrter Chat, Wiederholung und neuer Chat", async ({
  page: p,
}) => {
  await isolate(p);
  await p.setViewportSize({ width: 320, height: 480 });
  await login(p);
  const denied = "f".repeat(32);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let finishRetry!: () => void;
  const retryResponse = new Promise<void>((resolve) => {
    finishRetry = resolve;
  });
  let count = 0;
  await p.route("**/api/chats/" + denied, async (route) => {
    count++;
    await (count === 1 ? waiting : retryResponse);
    await route.fulfill({
      status: 403,
      json: { detail: "Kein Zugriff auf diesen Chat." },
    });
  });
  await p.evaluate(
    (id) => history.replaceState(null, "", "#chat/" + id),
    denied,
  );
  await p.reload();
  await expect(
    p.getByRole("status").filter({ hasText: "Chat wird geladen" }),
  ).toHaveCount(1);
  release();
  await expect(p.getByRole("alert")).toContainText("Kein Zugriff");
  await expect(
    p.getByRole("heading", { name: "Chat nicht verfügbar" }),
  ).toBeVisible();
  await audit(p, "Kein Zugriff");
  const retry = button(p, "Erneut versuchen");
  const nav = button(p, "Navigation öffnen");
  await retry.press("Enter");
  try {
    await expect.poll(() => count).toBe(2);
    await expect(retry).toBeFocused();
    await expect(retry).toBeDisabled();
    await expect(
      p.getByRole("status").filter({ hasText: "Erneuter Abruf" }),
    ).toBeVisible();
    await p.keyboard.press("Enter");
    await expect(composer(p)).toHaveCount(0);
    await nav.focus();
  } finally {
    finishRetry();
  }
  await expect(p.getByRole("alert")).toContainText("Kein Zugriff");
  expect(count).toBe(2);
  await expect(retry).toBeEnabled();
  await expect(nav).toBeFocused();
  await p.keyboard.press("Enter");
  await expect(button(p, "Navigation schließen")).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(nav).toBeFocused();
  await button(p, "Neuer Chat").press("Enter");
  await expect(composer(p)).toBeVisible();
  await expect(p.getByRole("alert")).toHaveCount(0);
});

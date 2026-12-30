import { test, expect } from "@playwright/test";
import { isolate, audit, button } from "./support";

test("T26 · Startfehler, Anmeldekorrektur und zweiter Faktor mit Tastatur", async ({
  page: p,
}) => {
  await isolate(p);
  await p.setViewportSize({ width: 320, height: 480 });
  await p.route(
    "**/api/boot",
    (route) =>
      route.fulfill({
        status: 503,
        json: { detail: "Server vorübergehend nicht verfügbar." },
      }),
    { times: 1 },
  );
  await p.goto("./");
  await expect(p.getByRole("alert")).toContainText("vorübergehend");
  await audit(p, "Serverfehler");
  await button(p, "Erneut versuchen").press("Enter");
  await expect(button(p, "Anmelden")).toBeVisible();
  const email = p.locator('input[name="email"]'),
    password = p.locator('input[name="password"]'),
    otp = p.locator('input[name="otp"]');
  await expect(password).toHaveAccessibleName("Passwort");
  await button(p, "Passwort vergessen?").press("Enter");
  await expect(p.locator('input[name="code"]')).toBeFocused();
  await expect(password).toHaveAccessibleName("Neues Passwort");
  await expect(password).toHaveAccessibleDescription("Mindestens 12 Zeichen");
  await button(p, "Zurück zur Anmeldung").press("Enter");
  await expect(email).toBeFocused();
  await email.fill("testperson@example.test");
  await p.keyboard.press("Tab");
  await expect(password).toBeFocused();
  await password.fill("Nur im Test");
  const reveal = button(p, "Passwort anzeigen");
  await reveal.press("Space");
  await expect(reveal).toHaveAttribute("aria-pressed", "true");
  await expect(password).toHaveAccessibleName("Passwort");
  await reveal.press("Space");
  await expect(password).toHaveAttribute("type", "password");
  const replies = [401, 428];
  await p.route("**/api/login", (route) => {
    const status = replies.shift() ?? 500;
    return route.fulfill({
      status,
      json: {
        detail:
          status === 401 ? "Eingaben prüfen." : "Zweiten Faktor eingeben.",
      },
    });
  });
  await button(p, "Anmelden").press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription("Eingaben prüfen.");
  await password.press("Enter");
  await expect(otp).toBeFocused();
  await expect(otp).toHaveAccessibleDescription("Zweiten Faktor eingeben.");
  await expect(otp).toBeInViewport();
  await audit(p, "Zweiter Faktor");
});

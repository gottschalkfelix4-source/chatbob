import { expect, type BrowserContext, type Page } from "@playwright/test";
import { login as signIn } from "./ui/support";

// The local suite signs in once per worker. No persistent cookies or changes to sign-in throttling.
let fixtureCookies: Awaited<ReturnType<BrowserContext["cookies"]>> = [];
export async function login(p: Page) {
  if (!fixtureCookies.length) {
    await signIn(p);
    expect(new URL(p.url()).origin).toBe("http://127.0.0.1:18183");
    fixtureCookies = await p.context().cookies("http://127.0.0.1:18183");
    return;
  }
  await p.context().addCookies(fixtureCookies);
  // Each test owns a fresh composer inside the throwaway server. Uploaded fixtures
  // from the previous test would otherwise be restored by draft autosave.
  const clearDraft = () =>
    p.request.put("http://127.0.0.1:18183/api/drafts/home:new:base", {
      headers: { "X-Chatbob": "1" },
      data: {},
    });
  let reset = await clearDraft();
  // The account-switch scenario deliberately signs out of the admin session.
  if (reset.status() === 401) {
    await signIn(p);
    fixtureCookies = await p.context().cookies("http://127.0.0.1:18183");
    reset = await clearDraft();
  }
  expect(reset.status()).toBe(200);
  await p.goto("./");
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeVisible();
  await expect(p.locator(".modelChoose")).toContainText("Werkstatt");
}

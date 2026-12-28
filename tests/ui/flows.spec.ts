import { test, expect, type Page } from "@playwright/test";
import { login, shot } from "./support";
import path from "node:path";

const compose = (p: Page) =>
  p.getByRole("textbox", { name: "Nachricht", exact: true });
async function signOut(p: Page) {
  await p.locator(".sidebar .profile").click();
  await p.getByRole("menuitem", { name: "Abmelden" }).click();
  await p.locator("input[name=email]").waitFor();
}

test("T06 drafts, temporary chat, same browser account switch", async ({
  page: p,
}) => {
  await login(p, "Lena");
  const input = compose(p);
  const saved = p.waitForResponse(
    (r) =>
      r.url().includes("drafts/home:new:base") &&
      r.request().method() === "PUT" &&
      r.request().postData()?.includes("Privates Rezept") === true,
  );
  await input.fill("Privates Rezept");
  await saved;
  await p.getByRole("button", { name: "Temporärer Chat" }).click();
  await expect(input).toHaveValue("");
  await input.fill("Private Kurznotiz");
  await p.getByRole("button", { name: "Temporärer Chat" }).click();
  await expect(input).toHaveValue("Privates Rezept");
  await signOut(p);
  await login(p, "Max");
  await expect(input).toHaveValue("");
  await expect(p.locator("body")).not.toContainText("Privates Rezept");
  expect(
    await p.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.startsWith("chatbob.")),
    ),
  ).toEqual([]);
  await signOut(p);
  await login(p, "Lena");
  await expect(input).toHaveValue("Privates Rezept");
  await input.fill("");
  await signOut(p);
});

test("T07 stream, offline, refresh, resume, stop", async ({
  page: p,
  context,
}) => {
  await login(p, "Lena");
  const input = compose(p);
  const calls: string[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send")) calls.push(r.url());
  });
  await input.fill("Bitte eine lange Antwort zum Stoppen.");
  await input.press("Enter");
  await expect(p.locator(".reply .prose")).toContainText("Abschnitt 2.");
  await shot(p, "streaming");
  await context.setOffline(true);
  await expect(p.locator(".reply")).toHaveCount(1);
  await context.setOffline(false);
  await p.reload();
  await expect(p.locator(".reply .prose")).toContainText("Abschnitt 4.");
  await p.getByRole("button", { name: "Stoppen", exact: true }).click();
  await expect(p.locator(".reply")).toContainText("Gestoppt");
  const partial = await p.locator(".reply .prose").textContent();
  await p.reload();
  await expect(p.locator(".reply")).toContainText("Gestoppt");
  await expect(p.locator(".reply .prose")).toHaveText(partial!);
  expect(partial).not.toContain("Abschnitt 119.");
  expect(calls).toHaveLength(1);
  await p.getByRole("button", { name: "Neuer Chat", exact: true }).click();
  await expect(p.locator(".reply")).toHaveCount(0);
});

test("T08 sending an edited question preserves original branch", async ({
  page: p,
}) => {
  await login(p, "Lena");
  const input = compose(p);
  await input.fill("2+3");
  await input.press("Enter");
  await expect(p.locator(".reply .prose")).toHaveText("5");
  await p.getByRole("button", { name: "Frage bearbeiten" }).click();
  await input.fill("Wie viel kosten die Server?");
  await input.press("Enter");
  await expect(p.locator(".reply")).toContainText("Arbeitsmappe");
  await expect(p.locator(".reply")).toHaveCount(1);
  await p.getByRole("button", { name: "Vorheriger Zweig" }).click();
  await expect(p.locator(".question .bubble")).toHaveText("2+3");
  await expect(p.locator(".reply .prose")).toHaveText("5");
  await p.getByRole("button", { name: "Nächster Zweig" }).click();
  await expect(p.locator(".reply")).toContainText("Arbeitsmappe");
  await p.getByRole("button", { name: "Erneut erzeugen", exact: true }).click();
  await expect(p.locator(".reply .prose")).toContainText("Arbeitsmappe");
  await expect(p.locator(".reply")).toContainText("2 / 2");
});

test("T09 context rejection retains composer and file after reload", async ({
  page: p,
}) => {
  await login(p, "Lena");
  await p
    .locator("input[type=file][multiple]")
    .setInputFiles(path.resolve("tests/fixtures/Bericht.docx"));
  await expect(p.locator(".docHead")).toContainText("Bericht.docx");
  const text = "Preis ".repeat(1850);
  const saved = p.waitForResponse(
    (r) =>
      r.url().includes("/drafts/") &&
      r.request().method() === "PUT" &&
      !!r.request().postData()?.includes("Preis Preis"),
  );
  await compose(p).fill(text);
  await compose(p).press("Enter");
  await expect(p.getByText("Kontext zu klein", { exact: false })).toBeVisible();
  await expect(compose(p)).toHaveValue(text);
  await saved;
  await p.reload();
  await expect(compose(p)).toHaveValue(text);
  await expect(p.locator(".filetag")).toContainText("Bericht.docx");
  await compose(p).fill("");
  await p.getByRole("button", { name: "Entfernen Bericht.docx" }).click();
});

test("T28 comparison selects exactly one follow-up path", async ({
  page: p,
}) => {
  await login(p);
  // The shared browser fixture may still have the draft from the two-tab Office test.
  await expect
    .poll(() =>
      p.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((e) => e.name.includes("/drafts/home:new:base")),
      ),
    )
    .toBe(true);
  for (const button of await p.locator(".composer .filetag .icon").all())
    await button.click();
  await expect(p.locator(".composer .filetag")).toHaveCount(0);
  await p.locator(".modelChoose").click();
  await p.getByRole("button", { name: "Alle Modelle & Vergleich" }).click();
  await p
    .getByRole("checkbox", { name: "Zwei bis vier Modelle vergleichen" })
    .check();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: /Kompakt/ })
    .first()
    .click();
  await p.getByRole("button", { name: "Vergleichen (2)" }).click();
  await compose(p).fill("2 + 3");
  await compose(p).press("Enter");
  const next = p.getByRole("button", { name: "Hier weiterchatten" });
  await expect(next).toHaveCount(2);
  await next.last().click();
  await expect(p.locator(".reply")).toHaveCount(1);
  await compose(p).fill("Noch eine Rechnung");
  const req = p.waitForRequest((r) => r.url().endsWith("/api/send"));
  await compose(p).press("Enter");
  const post = (await req).postDataJSON();
  expect(post.models).toHaveLength(1);
  expect(post.parent).toBeTruthy();
  await expect(p.locator(".reply")).toHaveCount(2);
  await expect(p.locator(".reply").last()).toContainText("Arbeitsmappe");
});

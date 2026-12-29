import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { login } from "../ui/support";

const root = ".local/pdf-ui/";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const password = "synthetic-local-test";
const chip = (p: Page, name = "Brief.odt") =>
  p.locator(".chiprow .fileTagOpen").filter({ hasText: name });

async function start(p: Page) {
  const unexpected: string[] = [];
  const views: string[] = [];
  p.on("pageerror", (e) => unexpected.push(e.message));
  p.on("console", (m) => {
    if (m.text().includes(password)) unexpected.push("secret in output");
  });
  await p.context().route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== "http://127.0.0.1:18183") {
      unexpected.push(url.hostname);
      return route.abort();
    }
    if (/\/api\/(send|plan|helpers)\b/.test(req.url()))
      unexpected.push("unexpected model action");
    if (
      req.url().includes(password) ||
      JSON.stringify(req.headers()).includes(password)
    )
      unexpected.push("secret header or URL");
    if (url.pathname === "/api/files/protected-preview")
      views.push(req.method());
    else if (req.postDataBuffer()?.includes(password))
      unexpected.push("password sent outside short preview");
    return route.continue();
  });
  await p.setViewportSize({ width: 1366, height: 850 });
  await login(p);
  expect(
    (
      await p.request.put("./api/drafts/home:new:base", {
        headers: { "X-Chatbob": "1" },
        data: {},
      })
    ).ok(),
  ).toBe(true);
  await p.reload();
  await expect(p.getByLabel("Nachricht", { exact: true })).toBeEditable();
  return { unexpected, views };
}

test("Protected chat attachment stays outside the library and expires", async ({
  page: p,
}) => {
  const { unexpected, views } = await start(p);
  await p
    .locator(".chat input[type=file][multiple]")
    .setInputFiles(root + "Gesperrt.pdf");
  await expect(
    p.getByRole("alert").filter({ hasText: "PDF geschützt" }),
  ).toBeVisible();
  expect(views).toEqual([]);
  await p.clock.install();
  await button(p, "Kurzansicht mit Passwort").click();
  const field = p.getByLabel("PDF-Passwort");
  await button(p, "Für diese Ansicht öffnen").click();
  await expect(p.getByText("Vorhandenes Passwort eingeben.")).toBeVisible();
  expect(views).toEqual([]);
  await field.fill(password);
  await field.press("Enter");
  await expect(p.locator(".shortPdf img")).toBeVisible();
  await expect(field).toHaveCount(0);
  await button(p, "Weiter").click();
  await expect(p.getByText("Seite 2 / 3")).toBeVisible();
  await expect
    .poll(() =>
      p
        .locator(".shortPdf img")
        .evaluate((im) => (im as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(300);
  expect(views).toEqual(["POST"]);
  expect(
    await p.evaluate(
      (v) => JSON.stringify([localStorage, sessionStorage]).includes(v),
      password,
    ),
  ).toBe(false);
  await p.clock.fastForward(181000);
  await expect(p.locator(".shortPdf")).toHaveCount(0);
  await button(p, "Kurzansicht mit Passwort").click();
  await expect(field).toHaveValue("");
  await button(p, "Ansicht schließen").click();
  await button(p, "Ohne diese Datei").click();
  expect(unexpected).toEqual([]);
  expect(views).toEqual(["POST"]);
});

test("Library: password preview closes on hiding and never reuses a password", async ({
  page: p,
}) => {
  const { unexpected, views } = await start(p);
  await button(p, "Bibliothek").click();
  const choose = p.waitForEvent("filechooser");
  await button(p, "Dateien hochladen").click();
  await (await choose).setFiles(root + "Gesperrt.pdf");
  await button(p, "Kurzansicht mit Passwort").click();
  await p.getByLabel("Startseite").fill("3");
  await p.getByLabel("PDF-Passwort").fill(password);
  await button(p, "Für diese Ansicht öffnen").click();
  await expect(p.getByText("Seite 3 / 3")).toBeVisible();
  await p.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      value: true,
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(p.locator(".shortPdf")).toHaveCount(0);
  expect(unexpected).toEqual([]);
  expect(views).toEqual(["POST"]);
});

test("ODT authentic copy only after explicit import and byte-identical download", async ({
  page: p,
}) => {
  const { unexpected, views } = await start(p);
  const hits: string[] = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/convert")) hits.push(r.url());
  });
  const upload = p.waitForResponse(
    (r) => r.url().endsWith("/api/files") && r.request().method() === "POST",
  );
  await p
    .locator(".chat input[type=file][multiple]")
    .setInputFiles(root + "Brief.odt");
  await expect(chip(p)).toBeVisible();
  await expect(p.locator(".editor:visible")).toHaveCount(0);
  await chip(p).click();
  await expect(p.getByText("ODT · v1 → DOCX")).toBeVisible();
  const record = JSON.parse(
    (await (await upload).text()).trim().split("\n").at(-1)!,
  ).file;
  await expect(p.locator(".editor:visible")).toContainText(
    "Das Original bleibt unverändert",
  );
  expect(hits.length).toBe(0);
  await expect(button(p, "Importieren und Anhang ersetzen")).toBeEnabled();
  await expect(p.locator(".editor:visible")).not.toContainText("Bibliothek.0");
  await p.screenshot({ path: root + "odt.png", animations: "disabled" });
  const result = p.waitForResponse((r) => r.url().endsWith("/convert"));
  await button(p, "Als Kopie importieren · DOCX").click();
  const response = await result;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON()).toEqual({ rev: 1, project: null });
  const copy = await response.json();
  expect(copy.id).not.toEqual(record.id);
  expect(copy.meta.origin).toEqual("conversion");
  await expect(p.locator(".chat")).toContainText("Brief.odt");
  await expect(p.locator(".editor:visible")).toContainText(
    "Prüfnummer Nord 1749",
  );
  const download = await p.request.get(
    "./api/files/" + record.id + "/download",
  );
  expect((await download.body()).equals(readFileSync(root + "Brief.odt"))).toBe(
    true,
  );
  expect(hits.length).toBe(1);
  expect(unexpected).toEqual([]);
  expect(views).toEqual([]);
});

test("Replacing an attached ODT keeps the draft text and unrelated attachments", async ({
  page: p,
}) => {
  const { unexpected } = await start(p);
  const input = p.getByLabel("Nachricht", { exact: true });
  await input.fill("Welcher Eintrag ist gemeint?");
  const choose = p.locator(".chat input[type=file][multiple]");
  await choose.setInputFiles({
    name: "Notiz.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Testnotiz"),
  });
  await chip(p, "Notiz.txt").click();
  await expect(p.locator(".editor:visible .docIdentity")).toContainText(
    "Notiz",
  );
  await choose.setInputFiles(root + "Brief.odt");
  await expect(chip(p)).toBeVisible();
  await expect(p.locator(".editor:visible .docIdentity")).toContainText(
    "Notiz",
  );
  await chip(p).click();
  const result = p.waitForResponse((r) => r.url().endsWith("/convert"));
  await button(p, "Importieren und Anhang ersetzen").click();
  const copy = await (await result).json();
  await expect(p.locator(".chat")).toContainText("Brief.docx");
  await expect(p.locator(".chat")).not.toContainText("Brief.odt");
  await expect(p.locator(".chat")).toContainText("Notiz.txt");
  await expect(input).toHaveValue("Welcher Eintrag ist gemeint?");
  await expect
    .poll(async () => {
      const r = await p.request.get("./api/drafts/home:new:base");
      const d = await r.json();
      return d.files?.map((x: { id: string }) => x.id).at(-1);
    })
    .toBe(copy.id);
  expect(unexpected).toEqual([]);
});

test("A late conversion cannot overwrite a newer draft", async ({
  page: p,
}) => {
  const { unexpected } = await start(p);
  const input = p.getByLabel("Nachricht", { exact: true });
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await p.route("**/convert", async (r) => {
    await wait;
    await r.fallback();
  });
  await p
    .locator(".chat input[type=file][multiple]")
    .setInputFiles(root + "Brief.odt");
  await chip(p).click();
  const requested = p.waitForRequest((r) => r.url().endsWith("/convert"));
  await button(p, "Importieren und Anhang ersetzen").click();
  await requested;
  try {
    await input.fill("Zwischenzeitlich geändert");
  } finally {
    release();
  }
  await expect(
    p.getByText(/Kopie gespeichert.*Anhang bleibt unverändert/),
  ).toBeVisible({ timeout: 15000 });
  await expect(input).toHaveValue("Zwischenzeitlich geändert");
  await expect(p.locator(".chat")).toContainText("Brief.odt");
  await expect(p.locator(".chat")).not.toContainText("Brief.docx");
  expect(unexpected).toEqual([]);
});

test("A second upload blocks replacement and equal filenames still resolve by object and revision", async ({
  page: p,
}) => {
  const { unexpected } = await start(p);
  const input = p.locator(".chat input[type=file][multiple]");
  const swap = button(p, "Importieren und Anhang ersetzen");
  await input.setInputFiles(root + "Brief.odt");
  await chip(p).click();
  await expect(swap).toBeEnabled();
  const tags = p.locator(".chat [data-file-ref]");
  const original = await tags.first().getAttribute("data-file-ref");
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await p.route("**/api/files", async (r) => {
    await hold;
    await r.fallback();
  });
  const requested = p.waitForRequest((r) => r.url().endsWith("/api/files"));
  await input.setInputFiles(root + "Brief.odt");
  await requested;
  try {
    await expect(swap).toHaveCount(0);
    await expect(p.locator(".chat .fileProgress")).toBeVisible();
  } finally {
    release();
  }
  await expect(tags).toHaveCount(2);
  const second = await tags.nth(1).getAttribute("data-file-ref");
  expect(second).not.toEqual(original);
  await chip(p).nth(1).click();
  await expect(swap).toBeEnabled();
  const result = p.waitForResponse((r) => r.url().endsWith("/convert"));
  await swap.click();
  const response = await result;
  expect(response.url()).toContain("/files/" + second + "/convert");
  const copy = await response.json();
  await expect(tags.first()).toHaveAttribute("data-file-ref", original!);
  await expect(tags.nth(1)).toHaveAttribute("data-file-ref", copy.id);
  expect(unexpected).toEqual([]);
});

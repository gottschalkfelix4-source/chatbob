// An empty catalog must still allow opening, editing and saving a private file.
// Called before configuring any service in the throw-away TLS environment.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export async function firstWorkbook(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const file = resolve(import.meta.dirname, "fixtures/Kosten.xlsx");
  const item = page
    .locator(".libraryEntries")
    .getByText("Kosten.xlsx", { exact: true });
  const requests = [];
  const monitor = (req) => {
    if (
      /\/api\/(send|voice|connections|models|services)(?:\/|$)/.test(
        new URL(req.url()).pathname,
      ) &&
      req.method() !== "GET"
    )
      requests.push(req.method());
  };
  page.on("request", monitor);
  await button("Bibliothek").click();
  const [dialog] = await Promise.all([
    page.waitForEvent("filechooser"),
    button("Dateien hochladen").click(),
  ]);
  await dialog.setFiles(file);
  await item.click();
  const cell = (address) =>
    page.locator('.workGrid:visible [data-cell="' + address + '"]');
  const head = page.locator(".docHead:visible");
  await expect(cell("D5")).toContainText("3.300");
  await cell("C3").click();
  const value = page.getByLabel("Formelzeile", { exact: true });
  await value.fill("165");
  await value.press("Enter");
  await expect(cell("D5")).toContainText("3.360");
  await button("Speichern").click();
  await button("Version speichern").click();
  await expect(head).toContainText("v2");
  await page.reload();
  await button("Bibliothek").click();
  await item.click();
  await expect(head).toContainText("v2");
  await expect(cell("D5")).toContainText("3.360");
  await cell("D5").click();
  await expect(value).toHaveValue("=SUM(D2:D4)");
  await button("Zellbezüge anzeigen").click();
  await page.getByRole("menuitem", { name: "Rechenweg anzeigen" }).click();
  const trace = page.getByRole("dialog", { name: "Rechenweg" });
  await button("Mit v1 vergleichen").click();
  await expect(trace.locator(".formulaRoot")).toContainText(
    /3\.300,00\s*€ → 3\.360,00\s*€/,
  );
  await button("Eingaben von Planung!D3").click();
  await expect(trace.locator("li").last()).toContainText(
    /150,00\s*€ → 165,00\s*€/,
  );
  await trace.getByRole("button", { name: "Schließen" }).click();
  await button("Herunterladen").click();
  const [download, response] = await Promise.all([
    page.waitForEvent("download"),
    page.waitForResponse((r) => r.url().endsWith("/download?rev=2")),
    page.getByRole("menuitem", { name: "Kosten.xlsx", exact: true }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "Kosten.xlsx");
  const bytes = readFileSync(await download.path());
  assert.equal(bytes.toString("ascii", 0, 2), "PK");
  assert(bytes.equals(await response.body()));
  assert(!bytes.equals(readFileSync(file)));
  page.off("request", monitor);
  assert.deepEqual(requests, []);
  return {
    manual: true,
    totals: [3300, 3360],
    comparedRevisions: [1, 2],
    matchingDownload: true,
    modelRequests: 0,
  };
}

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import path from "node:path";
import { login, shot } from "./support";
import { writeFileSync, mkdirSync } from "node:fs";

async function upload(page: Page, name: string) {
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles(path.resolve("tests/fixtures/" + name));
  await expect(page.locator(".docHead")).toContainText(name);
}
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function accept(page: Page, rev: number, proposal = false) {
  await button(page, proposal ? "Annehmen" : "Speichern").click();
  const note = page.getByRole("dialog").getByRole("checkbox");
  if (await note.count()) await note.check();
  await button(page, "Version speichern").click();
  await expect(page.locator(".docHead")).toContainText("v" + rev);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
async function request(page: Page, text: string) {
  await button(page, "Mit KI bearbeiten").click();
  await page.getByLabel("Nachricht", { exact: true }).fill(text);
  await page.getByLabel("Nachricht", { exact: true }).press("Enter");
  await button(page, "Änderungen prüfen").last().click();
  await expect(page.locator(".diff")).toHaveCount(1);
}
async function audit(p: Page, name: string) {
  const report = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const violations = report.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    count: v.nodes.length,
    examples: v.nodes.slice(0, 3).map((n) => n.target),
  }));
  mkdirSync(".local", { recursive: true });
  writeFileSync(
    ".local/axe-" + name + ".json",
    JSON.stringify(violations, null, 2),
  );
  expect.soft(violations, name).toEqual([]);
}
test("T10 · select P2, reject first draft, accept a second proposal, edit manually and restore", async ({
  page: p,
}) => {
  test.setTimeout(80000);
  await login(p);
  await upload(p, "Bericht.docx");
  await p
    .locator(".paragraph")
    .filter({ hasText: "Die Server kosten 2.400 Euro." })
    .click();
  await expect(p.getByLabel("P2", { exact: true })).toHaveValue(
    "Die Server kosten 2.400 Euro.",
  );
  await shot(p, "word");
  await audit(p, "docx");
  await request(p, "Formuliere den Satz zur Serverplanung um.");
  await expect(p.locator(".diff ins")).toContainText("vorgesehen");
  await button(p, "Verwerfen").click();
  await expect(p.locator(".reply")).toContainText("Vorschlag verworfen");
  await expect(p.locator(".docHead")).toContainText("v1");
  await p.locator(".paragraph").filter({ hasText: "P2" }).first().click();
  await request(p, "Noch einmal den Satz umformulieren.");
  await accept(p, 2, true);
  const paragraph = p.getByLabel("P2", { exact: true });
  await expect(paragraph).toHaveValue(
    "Für die Server sind 2.400 Euro vorgesehen.",
  );
  await paragraph.fill("Die Server werden 2.400 Euro kosten.");
  await paragraph.press("Control+Enter");
  await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
  await accept(p, 3);
  await expect(paragraph).toHaveValue("Die Server werden 2.400 Euro kosten.");
  await button(p, "Versionen").click();
  await expect(button(p, "Wiederherstellen")).toHaveCount(2);
  p.once("dialog", (d) => d.accept());
  await button(p, "Wiederherstellen").last().click();
  await expect(p.locator(".docHead")).toContainText("v4");
  await expect(paragraph).toHaveValue("Die Server kosten 2.400 Euro.");
});
test("T12 · edit title on slide 3, move to front, preserve notes, present", async ({
  page: p,
}) => {
  test.setTimeout(60000);
  await login(p);
  await upload(p, "Vortrag.pptx");
  await p.locator(".slideStrip button").nth(2).click();
  await expect(p.getByLabel("Notizen", { exact: true })).toHaveValue("Notiz 3");
  await audit(p, "pptx");
  await request(p, "Ändere die Überschrift in Netzwerk und Sicherheit.");
  await expect(p.locator(".diff ins")).toContainText("Netzwerk und Sicherheit");
  await accept(p, 2, true);
  const title = p.locator(".slideDetail textarea").first();
  await expect(title).toHaveValue("Netzwerk und Sicherheit");
  await button(p, "Nach vorne").click();
  await expect(p.locator(".slideStrip button").nth(1)).toContainText(
    "Netzwerk und Sicherheit",
  );
  await button(p, "Nach vorne").click();
  await expect(p.locator(".slideStrip button").nth(0)).toContainText(
    "Netzwerk und Sicherheit",
  );
  await expect(p.getByLabel("Notizen", { exact: true })).toHaveValue("Notiz 3");
  await accept(p, 3);
  await shot(p, "slides");
  await button(p, "Präsentieren").click();
  await expect(p.getByRole("dialog")).toContainText("Netzwerk und Sicherheit");
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
});
test("T13 · a second tab cannot overwrite or delete the first tab’s saved spreadsheet draft", async ({
  page: p,
  context,
}) => {
  test.setTimeout(90000);
  await login(p);
  await upload(p, "Kosten.xlsx");
  await expect(p.locator('[data-cell="C3"]')).toContainText("150");
  const id = await p.evaluate(async () => {
    const d = await (await fetch("./api/items?kind=file")).json();
    return d.items.find((x: any) => x.name === "Kosten.xlsx").id;
  });
  const second = await context.newPage();
  await second.goto("./");
  await second.getByRole("button", { name: "Bibliothek", exact: true }).click();
  await second
    .locator(".dataList")
    .getByText("Kosten.xlsx", { exact: true })
    .first()
    .click({ timeout: 8000 });
  await expect(second.locator('[data-cell="C3"]')).toContainText("150");
  const update = async (q: Page, value: string) => {
    await q.locator('[data-cell="C3"]').dblclick();
    await q.getByLabel("Zellwert").fill(value);
    await q.getByLabel("Zellwert").press("Enter");
  };
  await update(p, "165");
  await expect(p.locator(".docHead")).toContainText("Entwurf gesichert");
  await update(second, "170");
  await expect(
    second.getByText("Ein anderes Fenster", { exact: false }),
  ).toBeVisible();
  await expect(second.locator(".docHead")).toContainText("Konflikt");
  await accept(p, 2);
  await button(second, "Als separate Kopie prüfen").click();
  await button(second, "Version speichern").click();
  await expect(second.locator(".docHead")).toContainText("Kopie v1");
  await expect(second.locator('[data-cell="C3"]')).toContainText("170");
  const original = await p.request.get("./api/files/" + id + "/view");
  expect((await original.json()).view.sheets[0].cells.C3.value).toBe(165);
  await audit(p, "xlsx");
  await second.close();
});

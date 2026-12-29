import { test, expect, type Page } from "@playwright/test";
import { login } from "../ui/support";
import AxeBuilder from "@axe-core/playwright";
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
async function go(p: Page, name: string) {
  if (p.viewportSize()!.width === 360)
    await button(p, "Navigation öffnen").click();
  await button(p, name).click();
}
const headers = { "X-Chatbob": "1" };
for (const width of [1366, 360]) {
  test(
    "Neues Projekt, Projektwissen, Privatsphäre und Vorlage · " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 800 : 768 });
      await login(page);
      await go(page, "Projekte");
      await button(page, "Projekt").click();
      const dialog = page.getByRole("dialog");
      const name = "Probe " + width;
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      await dialog
        .getByLabel("Anweisungen")
        .fill("Immer nur sichtbare Quellen nennen.");
      await dialog.getByLabel("Nur Projektwissen", { exact: true }).check();
      await button(page, "Speichern").click();
      await expect(dialog).toHaveCount(0);
      await go(page, "Projekte");
      const section = page
        .locator(".pageBody section")
        .filter({ hasText: name })
        .first();
      await section.getByText(name, { exact: true }).click();
      await expect(
        section.getByText("Immer nur sichtbare Quellen nennen."),
      ).toBeVisible();
      await section
        .getByRole("button", { name: "Dateien", exact: true })
        .click();
      const [dialogFile] = await Promise.all([
        page.waitForEvent("filechooser"),
        button(page, "Dateien hochladen").click(),
      ]);
      const filename = "Projektakte" + width + ".txt";
      await dialogFile.setFiles({
        name: filename,
        mimeType: "text/plain",
        buffer: Buffer.from("Nutzbare Notizen zur Planung."),
      });
      await expect(page.getByText(filename, { exact: true })).toBeVisible();
      const box = section.getByRole("checkbox", {
        name: filename + " auswählen",
      });
      await box.check();
      await button(page, "Sammlung erstellen").click();
      await dialog.getByLabel("Name", { exact: true }).fill("Projektsammlung");
      await button(page, "Speichern").click();
      await expect(dialog).toHaveCount(0);
      await section
        .getByRole("button", { name: "Wissen", exact: true })
        .click();
      await expect(
        section.getByText("Projektsammlung", { exact: true }),
      ).toBeVisible();
      await section
        .getByRole("button", { name: "Übersicht", exact: true })
        .click();
      await expect(section.getByText(filename, { exact: false })).toBeVisible();
      const audit = await new AxeBuilder({ page })
        .include(".pageBody")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(audit.violations.map((v) => [v.id, v.nodes[0].target])).toEqual(
        [],
      );
      expect(
        await page
          .locator(".pageBody")
          .evaluate((el) => el.clientWidth >= el.scrollWidth - 1),
      ).toBe(true);
      await page.screenshot({
        path: ".local/library-ui/project-" + width + ".png",
      });
      await section
        .getByRole("button", { name: "Mehr", exact: true })
        .first()
        .click();
      await page
        .getByRole("menuitem", { name: "Als Vorlage verwenden" })
        .click();
      await expect(dialog.getByLabel("Anweisungen")).toHaveValue(
        "Immer nur sichtbare Quellen nennen.",
      );
      await expect(
        dialog.getByLabel("Nur Projektwissen", { exact: true }),
      ).toBeChecked();
      await button(page, "Speichern").click();
      await expect(dialog).toHaveCount(0);
      const projects = (
        await (
          await page.request.get("/api/items?kind=project", { headers })
        ).json()
      ).items;
      const copy = projects.find((x: any) => x.name === name + " (2)");
      expect(copy.meta.isolated).toBe(true);
      for (const kind of ["collection", "file", "chat"])
        expect(
          (
            await (
              await page.request.get(
                "/api/items?kind=" + kind + "&project=" + copy.id,
                { headers },
              )
            ).json()
          ).count,
        ).toBe(0);
    },
  );
}
test("Datei in ein Projekt verschieben und ohne Löschung lösen", async ({
  page,
}) => {
  await login(page);
  const res = await page.request.post("/api/items", {
    headers,
    data: { kind: "project", name: "Werkstatt", meta: { knowledge: true } },
  });
  const target = await res.json();
  await go(page, "Bibliothek");
  const filename = "Artikel-50.txt";
  await page.getByLabel("Dateien und Tags durchsuchen").fill(filename);
  const entry = page
    .locator(".libraryEntries .entry")
    .filter({ hasText: filename });
  const dialog = page.getByRole("dialog");
  const open = async () => {
    await entry.getByRole("button", { name: "Mehr", exact: true }).click();
    await page.getByRole("menuitem", { name: "Verschieben" }).click();
  };
  const move = async () => {
    await dialog.getByLabel("Inhalt und Auswirkungen geprüft").check();
    await dialog
      .getByRole("button", { name: "Verschieben", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  };
  await open();
  await dialog.getByLabel("Zielprojekt").selectOption(target.id);
  await expect(dialog.getByText("Danach · Werkstatt")).toBeVisible();
  await move();
  await expect(entry).toContainText("Werkstatt");
  await open();
  await expect(dialog.getByText("Danach · Privat")).toBeVisible();
  await move();
  await expect(entry).toContainText("Persönlich");
});

for (const width of [1366, 360]) {
  test("Bereinigte Kopie, nur eigene Auswahl · " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 800 : 768 });
    await login(page);
    if (width === 360) await button(page, "Navigation öffnen").click();
    await button(page, "Privater Plan " + width).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Verschieben" }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Zielprojekt")
      .selectOption({ label: "Ziel " + width });
    await expect(dialog).toContainText("Verschieben gesperrt");
    await expect(dialog).toContainText("Nur sachliche Fragen.");
    await expect(dialog).toContainText("Archivplan.md v1");
    const approval = dialog.getByLabel("Inhalt und Auswirkungen geprüft");
    await approval.check();
    await expect(
      dialog.getByRole("button", { name: "Verschieben" }),
    ).toBeDisabled();
    await dialog.getByLabel("Bereinigte Kopie erstellen").check();
    await expect(approval).not.toBeChecked();
    await expect(dialog).not.toContainText("Private Antwort");
    await expect(dialog).not.toContainText("Alternativer Zweig");
    await expect(dialog).not.toContainText("Vertraulicher Anhang");
    await expect(dialog).not.toContainText("An meinen Standort erinnern");
    await expect(dialog).not.toContainText("Archivplan.md");
    const q = "Liste nur die Termine auf.";
    await dialog.getByLabel(q).check();
    const save = dialog.getByRole("button", { name: "Auswahl kopieren" });
    await expect(save).toBeDisabled();
    await approval.check();
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBeTruthy();
    await page.screenshot({ path: ".local/library-ui/copy-" + width + ".png" });
    const created = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/copy"),
    );
    await save.click();
    expect((await created).ok()).toBeTruthy();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(q, { exact: true })).toBeVisible();
    await expect(
      page.getByText("Welche Arbeitsschritte sind sinnvoll?", { exact: true }),
    ).toHaveCount(0);
  });
}

for (const width of [1366, 360]) {
  test(
    "Gleicher Anzeigename · private Kopie und Vorschau · " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 800 : 768 });
      await login(page);
      if (width === 360) await button(page, "Navigation öffnen").click();
      await button(page, "Privater Plan " + width).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
      const d = page.getByRole("dialog");
      const lookup = d.getByLabel("Konto oder Gruppe suchen");
      const options = d.getByRole("combobox", {
        name: "Empfänger",
        exact: true,
      });
      await expect(
        options.locator("option").filter({ hasText: "Konto · Marie" }),
      ).toHaveCount(2);
      const calls: string[] = [];
      page.on("request", (r) => calls.push(r.url()));
      await lookup.fill("robin@example.test");
      await expect(
        options.locator("option").filter({ hasText: "Konto · Marie" }),
      ).toHaveCount(1);
      expect(calls.every((u) => !u.includes("robin"))).toBeTruthy();
      await options.selectOption({ index: 1 });
      await expect(d).toContainText("Persönlichen Kontext");
      await expect(
        d.getByRole("button", { name: "Teilen", exact: true }),
      ).toBeDisabled();
      await d
        .getByRole("button", {
          name: "Eigene Fragen in eine private Kopie übernehmen",
        })
        .click();
      await d.getByLabel("Welche Arbeitsschritte sind sinnvoll?").check();
      await d.getByLabel("Inhalt und Auswirkungen geprüft").check();
      const copy = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/copy"),
      );
      await d.getByRole("button", { name: "Auswahl kopieren" }).click();
      const saved = await (await copy).json();
      expect(saved.project).toBeNull();
      expect(saved.local).toBeTruthy();
      await expect(d).toHaveCount(0);
      await expect(
        page.getByText("Welche Arbeitsschritte sind sinnvoll?", {
          exact: true,
        }),
      ).toBeVisible();
      if (width === 360) await button(page, "Navigation öffnen").click();
      // Earlier cases leave identically named copies in projects. Only the
      // just-opened private copy can be shared with this recipient.
      const item = button(page, "Bereinigte Kopie").and(
        page.locator('[aria-current="page"]'),
      );
      await expect(item).toHaveCount(1);
      await item.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
      await lookup.fill("robin@example.test");
      await expect(
        options.locator("option").filter({ hasText: "Konto · Marie" }),
      ).toHaveCount(1);
      await options.selectOption({ index: 1 });
      await expect
        .poll(() =>
          calls.some((u) =>
            u.endsWith("/api/items/" + saved.id + "/share/review"),
          ),
        )
        .toBe(true);
      const approve = d.getByLabel("Inhalt und Auswirkungen geprüft");
      await expect(approve).toBeVisible();
      await expect(d).toContainText("1 berechtigtes Konto");
      await expect(d).toContainText("Vorschau der Momentaufnahme");
      await expect(d).not.toContainText("Privater Plan");
      await approve.check();
      await d
        .getByRole("combobox", { name: "Berechtigung", exact: true })
        .selectOption("view");
      await expect(approve).not.toBeChecked();
      await approve.check();
      await page.screenshot({
        path: ".local/library-ui/preview-" + width + ".png",
      });
      await d.getByRole("button", { name: "Teilen", exact: true }).click();
      await expect(d).toHaveCount(0);
    },
  );
}

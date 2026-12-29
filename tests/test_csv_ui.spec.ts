import { test, expect, type Page } from "@playwright/test";
import { login } from "./research_ui_support";

const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
const modal = (p: Page) => p.getByRole("dialog");
async function layout(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(
    await modal(p).evaluateAll((els) =>
      els.every((el) => el.clientWidth >= el.scrollWidth - 1),
    ),
  ).toBe(true);
}
for (const width of [1440, 360]) {
  test(
    "CSV and TSV preview cancellation and confirmed multi-upload " + width,
    async ({ page: p }) => {
      const errors: string[] = [],
        uploads: string[] = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("request", (r) => {
        if (r.url().endsWith("/api/files") && r.method() === "POST")
          uploads.push(r.url());
      });
      await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      await login(p);
      const input = p.locator(".chat input[type=file][multiple]");
      const first = {
        name: "Zahlen-" + width + ".csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          'Nummer;Betrag;Stadt;Notiz\n001;12,55;München;=2+2\n002;2,40;Köln;"A; B"\n',
          "latin1",
        ),
      };
      const other = {
        name: "Orte-" + width + ".tsv",
        mimeType: "text/tab-separated-values",
        buffer: Buffer.from("Nord\t2.10\nSüd\t15.20\n"),
      };
      await input.setInputFiles(first);
      const preview = modal(p).getByRole("region", { name: "Importvorschau" });
      await expect(preview).toContainText("München");
      await click(p, "Abbrechen");
      expect(uploads).toEqual([]);
      await input.setInputFiles([first, other]);
      await expect(preview).toContainText("München");
      await expect(preview).toContainText("001");
      await expect(modal(p)).toContainText("Windows-1252");
      await expect(modal(p)).toContainText("Als Text");
      await modal(p)
        .getByLabel("Datentyp für Spalte A", { exact: true })
        .selectOption("text");
      await modal(p)
        .getByLabel("Datentyp für Spalte B", { exact: true })
        .selectOption("number");
      await expect(
        p.getByRole("button", { name: "Nächste Datei" }),
      ).toBeEnabled();
      await layout(p);
      await p.screenshot({ path: ".local/research-ui/csv-" + width + ".png" });
      await click(p, "Nächste Datei");
      await expect(preview).toContainText("Süd");
      await modal(p)
        .getByLabel("Erste Zeile als Kopfzeile verwenden")
        .uncheck();
      await modal(p).getByLabel("Dezimalzeichen").selectOption(".");
      await expect(preview).toContainText("Nord");
      expect(uploads).toEqual([]);
      await layout(p);
      await click(p, "Importieren");
      await expect.poll(() => uploads.length).toBe(2);
      const tags = p.locator(".chiprow .fileTagOpen");
      await expect(tags).toHaveCount(2);
      await expect(p.locator(".editor:visible")).toHaveCount(0);
      await expect
        .poll(async () => {
          const r = await p.request.get("/api/items?kind=file");
          const body = await r.json();
          return (
            body.items.some(
              (x: any) =>
                x.name === first.name &&
                x.meta.options.infer.A === "text" &&
                x.meta.options.infer.B === "number" &&
                x.meta.options.encoding === "cp1252",
            ) &&
            body.items.some(
              (x: any) =>
                x.name === other.name &&
                x.meta.options.decimal === "." &&
                !x.meta.options.headers,
            )
          );
        })
        .toBe(true);
      await tags.filter({ hasText: other.name }).click();
      await expect(p.locator(".workGrid:visible .cells")).toContainText("Nord");
      await expect(p.locator(".workGrid:visible .cells")).not.toContainText(
        "München",
      );
      expect(errors).toEqual([]);
    },
  );
}

import { test, expect } from "@playwright/test";
import { login } from "./support";
import { writeFileSync } from "node:fs";

function stats(x: number[]) {
  const data = x.slice().sort((a, b) => a - b);
  const pct = (factor: number) =>
    Number(data[Math.ceil(factor * data.length) - 1].toFixed(2));
  return { n: x.length, p50: pct(0.5), p95: pct(0.95), max: pct(1) };
}
test("visible feedback and workbook recalculation latency", async ({
  page: p,
  browserName,
  browser,
}) => {
  test.skip(
    browserName !== "chromium",
    "Measurements recorded on one defined browser.",
  );
  test.setTimeout(100000);
  await login(p);
  const clicks: number[] = [],
    office: number[] = [],
    fullOffice: number[] = [],
    server: number[] = [];
  await p.evaluate(() => performance.setResourceTimingBufferSize(2000));
  for (let i = 0; i < 20; i++) {
    const ms = await p.evaluate(async () => {
      const time = performance.now();
      const result = new Promise<number>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("dialog absent")),
          3000,
        );
        const observer = new MutationObserver(() => {
          if (
            document.querySelector(
              '.modelPopup[data-state="open"]:not([inert])',
            )
          ) {
            observer.disconnect();
            clearTimeout(timer);
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(performance.now() - time)),
            );
          }
        });
        // A quick reopen reuses the element that is still fading out.
        // Measure the actual open state, including the attribute-only change.
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["data-state", "inert"],
        });
      });
      document.querySelector<HTMLButtonElement>(".modelChoose")!.click();
      return result;
    });
    clicks.push(ms);
    await p.keyboard.press("Escape");
    await expect(p.getByRole("dialog")).toHaveCount(0);
  }
  await p
    .getByRole("button", { name: "Dokument erstellen", exact: true })
    .click();
  await p.getByRole("dialog").locator("select").selectOption("xlsx");
  await p.getByText("Beispiel „Kosten.xlsx“", { exact: false }).click();
  await p.getByRole("button", { name: "Erstellen und öffnen" }).click();
  await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
  for (let i = 0; i < 20; i++) {
    const desired = 4 * (151 + i) + 2700;
    await p.locator('[data-cell="C3"]').dblclick();
    const input = p.getByLabel("Zellwert");
    await input.fill(String(i + 151));
    const times = await p.evaluate(async (expected) => {
      const start = performance.now();
      const input = document.querySelector<HTMLInputElement>(
        'input[aria-label="Zellwert"]',
      )!;
      const cell = document.querySelector('[data-cell="D5"]')!;
      const result = new Promise<{
        after: number;
        total: number;
        server: number;
      }>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("no valid sheet change")),
          4000,
        );
        const observer = new MutationObserver(() => {
          if (cell.textContent?.includes(expected)) {
            observer.disconnect();
            clearTimeout(timer);
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const entry = (
                  performance.getEntriesByType(
                    "resource",
                  ) as PerformanceResourceTiming[]
                )
                  .filter(
                    (r) => r.name.endsWith("/preview") && r.startTime >= start,
                  )
                  .at(-1);
                if (!entry)
                  return reject(
                    new Error("no resource timing for server response"),
                  );
                const end = performance.now();
                resolve({
                  after: end - entry.responseEnd,
                  total: end - start,
                  server: entry.responseEnd - entry.startTime,
                });
              }),
            );
          }
        });
        observer.observe(cell, {
          subtree: true,
          characterData: true,
          childList: true,
        });
      });
      input.blur();
      return result;
    }, desired.toLocaleString("de-DE"));
    office.push(times.after);
    fullOffice.push(times.total);
    server.push(times.server);
  }
  const report = {
    at: new Date().toISOString(),
    browser: browser.version(),
    viewport: p.viewportSize(),
    units: "ms",
    modelDialog: stats(clicks),
    workbookTotal: stats(fullOffice),
    workbookValidationAndNetwork: stats(server),
    workbookAfterValidation: stats(office),
  };
  console.log(JSON.stringify(report));
  writeFileSync(
    "docs/ui-performance.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  expect(report.modelDialog.p95).toBeLessThan(200);
  expect(report.workbookAfterValidation.p95).toBeLessThan(1000);
});

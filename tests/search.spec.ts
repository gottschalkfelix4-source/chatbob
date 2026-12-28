import { expect, test, type Page } from "@playwright/test";
import { login } from "./ui/support";
import AxeBuilder from "@axe-core/playwright";

async function open(p: Page) {
  await p.keyboard.press("Control+k");
  const modal = p.getByRole("dialog", { name: "Arbeitsbereich durchsuchen" });
  const field = modal.getByRole("searchbox");
  await expect(field).toBeFocused();
  return { modal, field };
}

test("Search stays local and jumps to an ancestor without losing the answer", async ({
  page: p,
}) => {
  await login(p);
  const remote: string[] = [],
    queries: string[] = [];
  p.on("request", (r) => {
    const u = new URL(r.url());
    if (
      u.hostname !== "127.0.0.1" ||
      /\/api\/(send|plan|web|research|knowledge\/query)/.test(u.pathname)
    )
      remote.push(r.url());
    if (u.pathname.endsWith("/api/search")) queries.push(r.method() + u.search);
  });
  const { modal, field } = await open(p);
  await field.fill("Abteilung Kosten");
  const row = modal.locator(".searchResult");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Kosten nach Abteilung");
  await field.press("ArrowDown");
  await expect(row).toBeFocused();
  await row.press("ArrowUp");
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(p.locator(".msg.question")).toBeFocused();
  await expect(p.locator(".msg.reply")).toContainText(
    "Daten möchtest du einbeziehen",
  );
  await open(p);
  await field.fill("„Kosten nach Abteilung“");
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(p.locator(".msg.question")).toBeFocused();
  await expect(p.locator(".msg.reply")).toBeVisible();
  expect(remote).toEqual([]);
  expect(queries.length).toBeGreaterThan(1);
  expect(queries.every((v) => v === "POST")).toBeTruthy();
});

test("Media, model filters, source sheet and task history", async ({
  page: p,
}) => {
  await login(p);
  const { modal, field } = await open(p);
  const tab = (name: string) =>
    modal.getByRole("button", { name, exact: true });
  await tab("Medien").click();
  await expect(modal.locator(".searchResult")).toHaveCount(1);
  await expect(modal.locator(".searchResult")).toContainText("Beleg.png");
  await tab("Chats").click();
  await field.fill("Daten einbeziehen");
  await tab("Filter").click();
  const model = modal.getByRole("combobox", { name: "Modell", exact: true });
  await model.selectOption({ label: "Kompakt" });
  await expect(modal.getByText("Keine Treffer")).toBeVisible();
  await model.selectOption({ label: "Werkstatt" });
  await expect(modal.locator(".searchResult")).toHaveCount(5);
  await tab("Filter zurücksetzen").click();
  await tab("Filter").click();
  await tab("Dateien").click();
  await field.fill("Speicher");
  await modal
    .getByRole("button", { name: /Kosten.xlsx/ })
    .first()
    .click();
  await expect(p.getByText(/Quelle · v1/)).toBeVisible();
  await expect(p.locator('[data-cell="A3"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await open(p);
  await tab("Aufgaben").click();
  await field.fill("Monatsbericht");
  await modal.locator(".searchResult").click();
  await expect(
    p
      .getByRole("dialog", { name: "Monatsbericht vorbereiten" })
      .locator(".taskHistory"),
  ).toBeVisible();
});

test("No stale result on rapid typing, accessible desktop and mobile filters", async ({
  page: p,
}) => {
  await login(p);
  const { modal, field } = await open(p);
  await p.route("**/api/search", async (route) => {
    const req = route.request().postDataJSON();
    if (req.q === "Server") await new Promise((r) => setTimeout(r, 700));
    await route.continue().catch(() => {});
  });
  const waiting = p.waitForRequest(
    (r) => r.url().endsWith("/search") && r.postDataJSON().q === "Server",
  );
  await field.fill("Server");
  await waiting;
  await field.fill("Daten einbeziehen");
  await expect(modal.locator(".searchResult")).toHaveCount(5);
  await p.waitForTimeout(720);
  await expect(modal.locator(".searchResult")).toHaveCount(5);
  await modal.screenshot({
    path: ".local/search-desktop.png",
    animations: "disabled",
  });
  await modal.getByRole("button", { name: "Filter", exact: true }).click();
  const report = await new AxeBuilder({ page: p })
    .include(".workspaceSearch")
    .analyze();
  expect(
    report.violations
      .filter((v) => ["serious", "critical"].includes(v.impact || ""))
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  for (const width of [390, 320]) {
    await p.setViewportSize({ width, height: 740 });
    await expect
      .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await modal
      .getByRole("button", { name: "Assistenten", exact: true })
      .click();
    await expect(modal.getByText("Keine Treffer")).toBeVisible();
    await modal.getByRole("button", { name: "Chats", exact: true }).click();
    await expect(modal.locator(".searchResult")).toHaveCount(5);
  }
  await modal.getByRole("button", { name: "Filter", exact: true }).click();
  await modal.screenshot({
    path: ".local/search-mobile.png",
    animations: "disabled",
  });
  await p.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

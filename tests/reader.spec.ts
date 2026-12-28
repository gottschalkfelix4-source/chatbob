import { test, expect } from "@playwright/test";
import { login } from "./ui/support";
test("Local browser drafts, two confirmed pages, manual handoff and clearing", async ({
  page: p,
}) => {
  await login(p);
  const sent: string[] = [];
  p.on("request", (r) => {
    if (
      r.postData()?.includes("Testnotiz-785") ||
      new URL(r.url()).hostname !== "127.0.0.1"
    )
      sent.push(r.url());
  });
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  await click("Entdecken");
  await click("Browser");
  const main = p.locator(".readingRoom");
  await main.locator("textarea").first().fill("museum.example");
  await click("Ziele speichern");
  await click("museum.example");
  await click("Abbrechen");
  await expect(main.locator("article")).toHaveCount(0);
  await click("museum.example");
  await click("Einmal abrufen");
  await expect(main.locator("article")).toContainText("Anleger");
  await main.locator("summary").filter({ hasText: "Formularentwurf" }).click();
  await main.getByLabel("Meine Frage").fill("Testnotiz-785");
  await main.locator(".readerLink").filter({ hasText: "Im Archiv" }).click();
  await click("Einmal abrufen");
  await expect(main.locator("article")).toContainText("4. Juli");
  await click("Zurück");
  await main.locator("summary").filter({ hasText: "Formularentwurf" }).click();
  await expect(main.getByLabel("Meine Frage")).toHaveValue("Testnotiz-785");
  await p.setViewportSize({ width: 360, height: 760 });
  await expect
    .poll(() => main.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await click("Übernehmen");
  await click("Übernahme vorbereiten");
  await expect(main.getByRole("link")).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  await click("Lesen fortsetzen");
  const download = p.waitForEvent("download");
  await click("Notizen und Entwürfe speichern");
  expect((await download).suggestedFilename()).toBe("Chatbob-Notizen.txt");
  p.once("dialog", (d) => d.accept());
  await click("Beenden");
  await expect(main.locator("article")).toHaveCount(0);
  expect(sent).toEqual([]);
});

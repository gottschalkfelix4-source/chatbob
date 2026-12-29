import { test, expect, type Page } from "@playwright/test";
import { audit, button, isolate } from "../accessibility/support";
import { addChatFiles, openAttachment } from "../chatAttachment";

const composer = (p: Page) =>
  p.getByRole("textbox", { name: "Message", exact: true });
const field = (p: Page, name: string) =>
  p.getByRole("combobox", { name, exact: true });
async function open(p: Page) {
  await isolate(p);
  await p.goto("./");
  await button(p, "English").click();
  await p.locator("input[name=email]").fill("admin@example.test");
}
async function signin(p: Page) {
  await p.locator("input[name=password]").fill("Test only! local 390");
  await button(p, "Sign in").click();
  await expect(composer(p)).toBeVisible();
  await expect(p.locator(".modelChoose")).toContainText("Werkstatt");
}
async function prefs(p: Page) {
  const b = await p.request.get("./api/boot", {
    headers: { "X-Chatbob": "1" },
  });
  expect(b.ok()).toBe(true);
  return (await b.json()).user.prefs;
}
test("Sign-in error follows language · settings persist independently · shortcuts restore focus", async ({
  page: p,
}) => {
  await open(p);
  const pw = p.locator("input[name=password]");
  await pw.fill("Incorrect · isolated");
  await button(p, "Sign in").click();
  const issue = p.getByRole("alert");
  await expect(issue).toHaveText("Invalid credentials or code");
  await expect(pw).toBeFocused();
  await button(p, "Deutsch").click();
  await expect(issue).toHaveText("Anmeldedaten oder Code ungültig");
  await button(p, "English").click();
  await expect(issue).toHaveText("Invalid credentials or code");
  await audit(p, "English sign-in error");
  await signin(p);
  await expect(button(p, "Dictate")).toBeVisible();
  await expect(button(p, "Voice chat")).toBeVisible();
  for (const [key, name] of [
    ["Control+Slash", "Shortcuts"],
    ["Control+k", "Search workspace"],
  ]) {
    await composer(p).focus();
    await p.keyboard.press(key);
    const dialog = p.getByRole("dialog", { name, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(
      /Arbeitsbereich durchsuchen|Tastenkürzel|Neuer Chat|Nachricht senden/,
    );
    await p.keyboard.press("Escape");
    await expect(composer(p)).toBeFocused();
  }
  await button(p, "Profile and settings · Ada").click();
  await p.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await field(p, "Interface").selectOption("en");
  await field(p, "Numbers and dates").selectOption("de-DE");
  await field(p, "Time zone").selectOption("America/New_York");
  await field(p, "Week starts on").selectOption("sunday");
  await field(p, "Units").selectOption("metric");
  await expect(p.locator(".settingsExample")).toContainText("12.345,67");
  await button(p, "Save").click();
  await expect(button(p, "Save")).toBeDisabled();
  await button(p, "Replies").click();
  await field(p, "Reply language").selectOption("Deutsch");
  await button(p, "Save").click();
  await expect(button(p, "Save")).toBeDisabled();
  await button(p, "Voice").click();
  await expect(field(p, "Speech recognition")).toHaveValue("de");
  await expect
    .poll(() => prefs(p))
    .toMatchObject({
      lang: "en",
      locale: "de-DE",
      zone: "America/New_York",
      startOfWeek: "sunday",
      units: "metric",
      answerLanguage: "Deutsch",
      speechLang: "de",
    });
  await p.reload();
  await expect(p.locator("html")).toHaveAttribute("lang", "en");
  await expect(composer(p)).toBeVisible();
  await audit(p, "English home");
});
test("Mobile · English reminder with independent time zone and daylight saving diagnostics", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 375, height: 720 });
  await open(p);
  await signin(p);
  await p.clock.setFixedTime(new Date("2031-03-27T23:30:00Z"));
  await composer(p).fill("Remind me tomorrow at 9 am Berlin time to review");
  await composer(p).press("Enter");
  const modal = p.getByRole("dialog", { name: "Schedule reminder" });
  await expect(modal).toBeVisible();
  await expect(
    modal.getByRole("combobox", { name: "Time zone", exact: true }),
  ).toHaveValue("Europe/Berlin");
  const start = modal.getByLabel("Start", { exact: true });
  await expect(start).toHaveValue("2031-03-29T09:00");
  await start.fill("2031-03-30T02:30");
  await button(p, "Preview").click();
  await expect(modal.getByRole("alert")).toContainText(
    "2031-03-30 02:30 · This time does not exist",
  );
  await expect(modal.getByRole("alert")).toContainText("Skip or Shift");
  await expect(button(p, "Save schedule")).toHaveCount(0);
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await audit(p, "English DST error");
  await modal.getByLabel("Missing time").selectOption("next");
  const plan = p.waitForResponse("**/api/tasks/preview");
  await button(p, "Preview").click();
  expect((await (await plan).json()).next).toEqual([
    Date.parse("2031-03-30T01:30:00Z"),
  ]);
  await expect(modal.locator(".taskTimeChange")).toContainText("shifted");
  await expect(button(p, "Save schedule")).toBeEnabled();
  await p.keyboard.press("Escape");
  expect(
    (
      await (
        await p.request.get("./api/tasks", { headers: { "X-Chatbob": "1" } })
      ).json()
    ).length,
  ).toBe(0);
});
test("Support ID and provider status survive translation in HTTP and streamed errors", async ({
  page: p,
}) => {
  await open(p);
  await signin(p);
  const form = composer(p);
  await p.route(
    "**/api/plan",
    (r) =>
      r.fulfill({
        status: 500,
        headers: { "X-Support-Code": "a11b2233ff09" },
        json: { detail: "Verarbeitung fehlgeschlagen" },
      }),
    { times: 1 },
  );
  await form.fill("Check the queue");
  await form.press("Enter");
  await expect(
    p.getByText("Processing failed · a11b2233ff09", { exact: true }),
  ).toBeVisible();
  await button(p, "New chat").click();
  await form.fill("Check the service");
  await form.press("Enter");
  // The local workday fixture accepts only its budget model and rejects the selected workshop model.
  await expect(
    p.getByRole("alert").filter({
      hasText: "HTTP 422 · The provider expects different parameters",
    }),
  ).toBeVisible();
});

for (const region of ["de-DE", "en-GB"]) {
  test(
    "Regional calculation from source to selection and chart · " + region,
    async ({ page: p, request }) => {
      await open(p);
      await signin(p);
      const config = await p.request.patch("./api/profile", {
        headers: { "X-Chatbob": "1" },
        data: { lang: "en", locale: region },
      });
      expect(config.ok()).toBe(true);
      expect((await request.get("http://127.0.0.1:18462/finish")).ok()).toBe(
        true,
      );
      await p.reload();
      await button(p, "New chat").click();
      await p.locator(".modelChoose").click();
      await button(p, "All models & comparison").click();
      await p
        .getByRole("dialog")
        .getByRole("button", { name: /Büromodell/ })
        .first()
        .click();
      await expect(p.locator(".modelChoose")).toContainText("Büromodell");
      const separator = region === "de-DE" ? "," : ".";
      const values = Array.from(
        { length: 1200 },
        (_, i) =>
          i +
          1 +
          ";" +
          (i === 0 ? "20.10345" : "19.98").replace(".", separator),
      );
      await addChatFiles(p, {
        name: "Costs.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Item;Cost\n" + values.join("\n") + "\n"),
      });
      await expect(field(p, "Decimal mark")).toHaveValue(separator);
      await button(p, "Import").click();
      await openAttachment(p, "Costs.csv");
      await expect(
        p.locator('.workGrid:visible [data-cell="B2"]'),
      ).toBeVisible();
      await composer(p).fill("What is the sum of all values in column B?");
      await composer(p).press("Enter");
      const source = p.locator(".sourceCalculation");
      await expect(source).toContainText("Calculated locally");
      const count = region === "de-DE" ? "1.200" : "1,200";
      const sum = region === "de-DE" ? "23.976,12345" : "23,976.12345";
      await expect(source).toContainText("Sum " + sum);
      await expect(source).toContainText(count + " values");
      await expect(source).toContainText("B2:B1201");
      await source.click();
      const stats = p.locator(".sheetStats:visible");
      await expect(stats).toContainText("Σ " + sum);
      await expect(stats).toContainText(count + " numbers");
      await expect(stats).toContainText(
        "Ø " + "19.980102875".replace(".", separator),
      );
      const range = p.getByLabel("Cell address", { exact: true });
      await range.fill("B2:B4");
      await range.press("Enter");
      const section = "60.06345".replace(".", separator);
      await expect(stats).toContainText("Σ " + section);
      if (await button(p, "Spreadsheet tools").isVisible())
        await button(p, "Spreadsheet tools").click();
      await button(p, "Summarize and export").click();
      const chart = p.getByRole("dialog", { name: "Summarize table" });
      await expect(
        chart.getByRole("checkbox", { name: "Selected rows only 2–4" }),
      ).toBeChecked();
      await expect(field(p, "Value column")).toHaveValue("B");
      await field(p, "Group by").selectOption("A");
      await expect(chart.locator(".csvTotal")).toContainText("Sum " + section);
      await expect(chart.locator(".csvTotal")).toContainText("3 of 3 included");
      await chart.getByRole("button", { name: "Data table" }).click();
      await expect(chart.getByRole("cell")).toHaveCount(3);
      await expect(chart.getByRole("cell").first()).toHaveText(
        "20.10345".replace(".", separator),
      );
    },
  );
}

test.describe("CSV with regional number and date formats in a western time zone", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  for (const [region, mark, date] of [
    ["de-DE", ",", "04.07.2031"],
    ["de-CH", ".", "04.07.2031"],
    ["en-GB", ".", "04/07/2031"],
  ]) {
    test(region, async ({ page: p }) => {
      await open(p);
      await signin(p);
      const settings = await p.request.patch("./api/profile", {
        headers: { "X-Chatbob": "1" },
        data: { lang: "en", locale: region, zone: "America/Los_Angeles" },
      });
      expect(settings.ok()).toBe(true);
      await p.reload();
      await button(p, "New chat").click();
      const opened = p.waitForResponse(/\/api\/files\/[^/]+\/view\?rev=1/);
      await addChatFiles(p, {
        name: region + ".csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Date;Cost\n2031-07-04;1234" + mark + "56\n"),
      });
      await expect(field(p, "Decimal mark")).toHaveValue(mark);
      await expect(p.locator(".csvStats")).toContainText("2 columns");
      await button(p, "Import").click();
      await openAttachment(p, region + ".csv");
      const data = await (await opened).json();
      const source = data.view.sheets[0].cells;
      expect(source.A2).toMatchObject({ type: "d", value: "2031-07-04" });
      expect(source.B2).toMatchObject({ type: "n", value: 1234.56 });
      const cell = (at: string) =>
        p.locator('.workGrid:visible [data-cell="' + at + '"]');
      await expect(cell("A2")).toHaveText(date);
      await expect(cell("A2")).toHaveAttribute("aria-label", "A2 " + date);
      await expect(cell("B2")).toHaveText(
        await p.evaluate((locale) => (1234.56).toLocaleString(locale), region),
      );
      await cell("B2").click();
      const value = p.getByLabel("Formula bar", { exact: true });
      await expect(value).toHaveValue("1234" + mark + "56");
      await value.fill("1250" + mark + "75");
      await value.press("Enter");
      await expect(cell("B2")).toHaveText(
        await p.evaluate((locale) => (1250.75).toLocaleString(locale), region),
      );
      await button(p, "Save").click();
      const saved = p.waitForResponse(/\/api\/files\/[^/]+\/view\?rev=2/);
      await button(p, "Save version").click();
      const updated = (await (await saved).json()).view.sheets[0].cells;
      expect(updated.B2).toMatchObject({
        type: "n",
        value: 1250.75,
        raw: "1250" + mark + "75",
      });
      expect(updated.A2).toMatchObject(source.A2);
    });
  }
});

import { expect, test, type Page } from "@playwright/test";
import { login } from "../ui/support";
import { audit } from "../accessibility/support";
import { addChatFiles, attachedInChat } from "../chatAttachment";

const headers = { "X-Chatbob": "1" };
type Gate = "first" | "second";
type Format = "xlsx" | "docx" | "pptx";
type Turn = { chat: string; answer: string };
type FileRef = { id: string; rev: number; name: string };
const parts = {
  xlsx: "xl/workbook.xml",
  docx: "word/document.xml",
  pptx: "ppt/presentation.xml",
};

async function control(
  page: Page,
  action: Gate | "reset" | "events" | "release" = "events",
): Promise<string[]> {
  const response = await page.request.post("./api/__liveoffice/" + action, {
    headers,
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

const blocked = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page, baseURL }) => {
  const requests: string[] = [];
  blocked.set(page, requests);
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) return route.continue();
    requests.push(url.hostname);
    return route.abort();
  });
  await login(page);
  await control(page, "reset");
});

test.afterEach(async ({ page }) => {
  try {
    expect(await control(page, "release")).not.toContain("unexpected-network");
    expect(blocked.get(page)).toEqual([]);
  } finally {
    blocked.delete(page);
  }
});

async function ask(page: Page, text: string, editing = false): Promise<Turn> {
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(text);
  if (editing)
    await expect(page.locator(".chiprow")).toContainText("Kundenliste.xlsx");
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/send", {
      timeout: 12000,
    }),
    input.press("Enter"),
  ]);
  expect(response.status()).toBe(200);
  const sent = await response.json();
  expect(sent.answers).toHaveLength(1);
  return { chat: sent.chat, answer: sent.answers[0] };
}

async function answer(page: Page, turn: Turn) {
  const response = await page.request.get("./api/chats/" + turn.chat, {
    headers,
  });
  expect(response.ok()).toBe(true);
  const data = await response.json();
  return data.messages.find((m: { id: string }) => m.id === turn.answer);
}

async function held(page: Page, turn: Turn, kind: Format | "fill", gate: Gate) {
  const events = [kind, "first", ...(gate === "second" ? ["second"] : [])];
  await expect.poll(() => control(page)).toEqual(events);
  const current = await answer(page, turn);
  expect(current.state).toBe("running");
  expect(current.meta.generated).toBeFalsy();
  expect(current.meta.proposal).toBeFalsy();
  if (kind === "fill") {
    expect(current.text).toBe("");
    expect(current.meta.liveOffice).toMatchObject({
      mode: "edit",
      rowCount: gate === "first" ? 2 : 7,
    });
  }
}

async function finished(page: Page, turn: Turn): Promise<FileRef> {
  await expect.poll(async () => (await answer(page, turn)).state).toBe("done");
  const result = await answer(page, turn);
  expect(result.meta.liveOffice).toBeUndefined();
  expect(result.meta.generated).toMatchObject({
    rev: 1,
    id: expect.any(String),
  });
  return result.meta.generated;
}

async function native(page: Page, file: FileRef, format: Format) {
  expect(file.name.toLowerCase().endsWith("." + format)).toBe(true);
  const response = await page.request.get(
    "./api/files/" + file.id + "/download?rev=" + file.rev,
    { headers },
  );
  expect(response.ok()).toBe(true);
  const bytes = await response.body();
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(bytes.includes(Buffer.from(parts[format]))).toBe(true);
  return bytes;
}

async function revisions(page: Page, file: FileRef) {
  const response = await page.request.get(
    "./api/files/" + file.id + "/versions",
    { headers },
  );
  expect(response.ok()).toBe(true);
  const versions: { rev: number }[] = await response.json();
  return versions.map((v) => v.rev);
}

const live = (page: Page, format: Format = "xlsx") =>
  page.locator('.docPane .liveOffice[data-format="' + format + '"]');
const finalHead = (page: Page) => page.locator(".docPane .docHead:visible");
const generated = (page: Page) => page.locator(".generatedFile");
const prompt = (fmt: Format) => "Erstelle eine Datei als " + fmt;
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

for (const format of ["xlsx", "docx", "pptx"] as const) {
  test(
    format +
      " zeigt zwei echte Zwischenstände vor dem Wechsel in den nativen Editor",
    async ({ page }) => {
      const turn = await ask(page, prompt(format));
      const pane = live(page, format);
      const sheet = format === "xlsx";
      const preview = pane.locator(
        sheet
          ? ".liveOfficeGrid"
          : format === "docx"
            ? ".liveOfficePaper"
            : ".liveOfficeSlide",
      );
      const first = sheet ? "Papier" : "Pavillon aufstellen";
      const second = sheet ? "Ordner" : "Girlanden befestigen";
      const last = sheet ? "Stifte" : "Lichterkette testen";
      await expect(pane).toBeVisible();
      await expect(page.locator(".chatPane")).toBeVisible();
      await expect(
        preview.getByText(first, { exact: false }).first(),
      ).toBeVisible();
      await expect(preview).not.toContainText(second);
      await expect(finalHead(page)).toHaveCount(0);
      await expect(generated(page)).toHaveCount(0);
      await held(page, turn, format, "first");
      await control(page, "first");
      await expect(
        preview.getByText(second, { exact: false }).first(),
      ).toBeVisible();
      await expect(preview).not.toContainText(last);
      await held(page, turn, format, "second");
      await control(page, "second");
      await expect(finalHead(page)).toContainText("." + format);
      await expect(pane).toHaveCount(0);
      const editor = page.locator(".docPane .editor:visible");
      const content = editor.locator(
        sheet ? ".workGrid" : format === "docx" ? ".wordPage" : ".slideCanvas",
      );
      await expect(content).toContainText(last);
      await expect(generated(page)).toBeVisible();
      await native(page, await finished(page, turn), format);
      expect(await control(page)).toEqual([format, "first", "second", "done"]);
    },
  );
}

async function fillTemplate(page: Page) {
  const initial = await ask(
    page,
    "mach mal eine kleine excel mit kunden vorlage",
  );
  const grid = page.locator(".docPane .workGrid:visible");
  await expect(grid.locator('[data-cell="B3"]')).toContainText("Firma");
  const file = await finished(page, initial);
  const original = await native(page, file, "xlsx");
  expect(await control(page)).toEqual(["template", "done"]);
  await control(page, "reset");
  const turn = await ask(page, "füll die mal mit 10 beispielkunden aus", true);
  expect(turn.chat).toBe(initial.chat);
  return { turn, file, original, grid };
}

test("Word · Ein markiertes Wort kann mit der KI ausgetauscht werden", async ({
  page,
}) => {
  await control(page, "release");
  const first = await ask(page, prompt("docx"));
  const file = await finished(page, first);
  const paragraph = page
    .locator(".docPane .paragraph")
    .filter({ hasText: "Pavillon aufstellen" });
  await paragraph.click();
  const field = page.locator(".docPane .paragraph.selected textarea");
  await expect(field).toHaveValue(/Pavillon aufstellen$/);
  await field.press("End");
  await field.press("Control+Shift+ArrowLeft");
  await expect(page.locator(".docPane footer")).toContainText(/P\d+ · \d+–\d+/);
  await button(page, "Mit KI bearbeiten").click();
  await expect(page.locator(".chiprow")).toContainText(/P\d+ · \d+–\d+/);
  const turn = await ask(page, "Ersetze das markierte Wort durch abbauen.");
  await expect(button(page, "Annehmen")).toBeEnabled();
  const result = await answer(page, turn);
  expect(
    result.meta.context.find((e: { kind: string }) => e.kind === "file"),
  ).toMatchObject({
    id: file.id,
    rev: 1,
    scope: "extract",
    count: 1,
  });
  expect(await revisions(page, file)).toEqual([1]);
  await button(page, "Annehmen").click();
  await button(page, "Version speichern").click();
  await expect(finalHead(page)).toContainText("v2");
  await expect(page.locator(".docPane .editor:visible")).toContainText(
    "Pavillon abbauen",
  );
  expect(await revisions(page, file)).toEqual([2, 1]);
});

for (const format of ["docx", "pptx"] as const) {
  test(
    format +
      " · Rückfrage und Folgeänderung nach dem Schließen beziehen sich auf dieselbe Datei",
    async ({ page }) => {
      await control(page, "release");
      const first = await ask(page, prompt(format));
      await expect(finalHead(page)).toContainText("." + format);
      const file = await finished(page, first);
      const original = await native(page, file, format);
      await button(page, "Datei schließen").click();
      const input = page.getByLabel("Nachricht", { exact: true });
      const question = "Was steht in der Datei zum Pavillon?";
      await input.fill(question);
      await expect(page.locator(".chiprow")).toContainText(
        "Lesen · " + file.name,
      );
      const read = await ask(page, question);
      await expect(page.locator(".reply").last()).toContainText(
        "Im Abschnitt Vorbereitung",
      );
      expect((await answer(page, read)).meta.edit).toBe(false);
      expect(await revisions(page, file)).toEqual([1]);
      const instruction =
        "Ersetze „Pavillon aufstellen“ durch „Pavillon abbauen“.";
      await input.fill(instruction);
      await expect(editChip(page)).toContainText(file.name);
      const edit = await ask(page, instruction);
      await expect(button(page, "Annehmen")).toBeEnabled();
      const message = await answer(page, edit);
      expect(message.meta.edit).toBe(true);
      expect(message.meta.context).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: file.id, rev: 1 }),
        ]),
      );
      await button(page, "Annehmen").click();
      await button(page, "Version speichern").click();
      await expect(finalHead(page).locator("small")).toContainText("v2");
      await expect(page.locator(".docPane .editor:visible")).toContainText(
        "Pavillon abbauen",
      );
      expect(await revisions(page, file)).toEqual([2, 1]);
      expect((await native(page, file, format)).equals(original)).toBe(true);
      expect(
        (await native(page, { ...file, rev: 2 }, format)).equals(original),
      ).toBe(false);
      expect((await control(page)).slice(-4)).toEqual([
        "inspect",
        "done",
        "revise",
        "done",
      ]);
    },
  );
}

test("Excel zeigt 2, 7 und 10 neue Zeilen, erst die Bestätigung speichert Version 2", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const { turn, file, original, grid } = await fillTemplate(page);
  const pane = live(page);
  const changed = (address: string) =>
    pane.locator(
      '.liveOfficeGrid [data-cell="' + address + '"][data-changed="true"]',
    );
  await expect(changed("B4")).toHaveText("Beispiel 1");
  await expect(changed("B5")).toHaveText("Beispiel 2");
  await expect(changed("B6")).toHaveCount(0);
  await expect(pane.locator('[data-live-latest="true"]').first()).toBeVisible();
  await expect(button(page, "Annehmen")).toHaveCount(0);
  await held(page, turn, "fill", "first");
  expect(await revisions(page, file)).toEqual([1]);
  await control(page, "first");
  await expect(changed("B10")).toHaveText("Beispiel 7");
  await expect(changed("B11")).toHaveCount(0);
  await held(page, turn, "fill", "second");
  await page.screenshot({ path: ".local/liveoffice/edit.png" });
  expect((await native(page, file, "xlsx")).equals(original)).toBe(true);
  await control(page, "second");
  await expect(pane).toHaveCount(0);
  await expect(grid.locator('[data-cell="B13"]')).toHaveText("Beispiel 10");
  const accept = button(page, "Annehmen");
  await expect(accept).toBeEnabled();
  const final = await answer(page, turn);
  expect(final.meta.proposal).toBeTruthy();
  expect(final.meta.liveOffice).toBeUndefined();
  expect(await revisions(page, file)).toEqual([1]);
  await accept.click();
  const confirm = button(page, "Version speichern");
  await expect(confirm).toBeEnabled();
  expect(await revisions(page, file)).toEqual([1]);
  await confirm.click();
  await expect(finalHead(page).locator("small")).toContainText("v2");
  expect(await revisions(page, file)).toEqual([2, 1]);
  expect((await native(page, file, "xlsx")).equals(original)).toBe(true);
  expect(
    (await native(page, { ...file, rev: 2 }, "xlsx")).equals(original),
  ).toBe(false);
  const saved = await page.request.get(
    "./api/files/" + file.id + "/view?rev=2",
    { headers },
  );
  expect(saved.ok()).toBe(true);
  const { view } = await saved.json();
  for (let i = 1; i <= 10; i++)
    expect(view.sheets[0].cells["B" + (i + 3)].value).toBe("Beispiel " + i);
});

async function openReview(page: Page) {
  const context = await fillTemplate(page);
  await expect(live(page).locator(".liveOfficeGrid")).toContainText(
    "Beispiel 2",
  );
  await held(page, context.turn, "fill", "first");
  await control(page, "release");
  await expect(context.grid.locator('[data-cell="B13"]')).toHaveText(
    "Beispiel 10",
  );
  await page.locator(".docTools .reviewToggle").click();
  await expect(page.locator(".reviewGroup")).toHaveCount(10);
  return context;
}

test("Kundenzeilen auswählen, korrigieren, wieder öffnen und beide Versionen vergleichen", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const { file, original, turn } = await openReview(page);
  const selectRow = (n: number) =>
    page.getByRole("checkbox", { name: "Kontakte!" + n, exact: true });
  await button(page, "Keine auswählen").click();
  await expect(button(page, "Annehmen")).toBeDisabled();
  await selectRow(4).check();
  await selectRow(6).check();
  await button(page, "Wert ändern · Kontakte!B4").click();
  const field = page.getByLabel("Kontakte!B4", { exact: true });
  await field.fill("Muster Handel");
  await expect(button(page, "Annehmen")).toBeDisabled();
  await button(page, "Korrektur übernehmen · Kontakte!B4").click();
  const review = page.locator(".changeReview");
  await expect(review).toContainText("Muster Handel");
  await button(page, "Rückgängig").click();
  await expect(review).not.toContainText("Muster Handel");
  await button(page, "Wiederholen").click();
  await expect(review).toContainText("Muster Handel");
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  await expect(button(page, "Annehmen")).toBeEnabled();
  await page.screenshot({ path: ".local/liveoffice/review.png" });
  await button(page, "Datei schließen").click();
  await button(page, "Änderungen prüfen").click();
  await expect(selectRow(4)).toBeChecked();
  await expect(selectRow(5)).not.toBeChecked();
  await expect(selectRow(6)).toBeChecked();
  await expect(review).toContainText("Muster Handel");
  await button(page, "Annehmen").click();
  await expect(page.getByRole("dialog")).toContainText("10 von 50");
  expect(await revisions(page, file)).toEqual([1]);
  await button(page, "Version speichern").click();
  await expect(finalHead(page)).toContainText("v2");
  const response = await page.request.get(
    "./api/files/" + file.id + "/view?rev=2",
    { headers },
  );
  const cells = (await response.json()).view.sheets[0].cells;
  expect(cells.B4.value).toBe("Muster Handel");
  expect(cells.B5?.value || "").toBe("");
  expect(cells.B6.value).toBe("Beispiel 3");
  expect((await native(page, file, "xlsx")).equals(original)).toBe(true);
  expect((await answer(page, turn)).meta).toMatchObject({
    acceptedTargets: 10,
    proposedTargets: 50,
  });
  await button(page, "Versionen").click();
  await button(page, "Versionen vergleichen").click();
  const compare = page.locator(".versionCompare");
  await expect(compare).toContainText("Muster Handel");
  await expect(compare).not.toContainText("Beispiel 2");
  await page.screenshot({ path: ".local/liveoffice/compare.png" });
  await button(page, "Versionen tauschen").click();
  await expect(compare.locator("select").first()).toHaveValue("2");
  await expect(compare).toContainText("Muster Handel");
  expect(await revisions(page, file)).toEqual([2, 1]);
});

test("Mobile Auswahl bleibt leer und verworfene Vorschläge werden nicht wiederhergestellt", async ({
  page,
}) => {
  const { file, turn } = await openReview(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await button(page, "Keine auswählen").click();
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  await button(page, "Datei schließen").click();
  await button(page, "Änderungen prüfen").click();
  await expect(page.locator(".changeReview")).toContainText("0 von 50");
  await expect(button(page, "Annehmen")).toBeDisabled();
  await button(page, "Alle auswählen").click();
  await expect(button(page, "Annehmen")).toBeEnabled();
  await page.screenshot({ path: ".local/liveoffice/review-mobile.png" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await button(page, "Verwerfen").click();
  await expect(page.locator(".workGrid")).toBeVisible();
  expect((await answer(page, turn)).meta.proposalState).toBe("rejected");
  expect(await revisions(page, file)).toEqual([1]);
});

test("Neue Anfrage trägt die Basisversion ein und sendet nichts von selbst", async ({
  page,
}) => {
  const { file, turn } = await openReview(page);
  const retry = button(page, "Neu anfragen");
  page.once("dialog", (dialog) => dialog.dismiss());
  await retry.click();
  await expect(page.locator(".changeReview")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await retry.click();
  await expect(page.locator(".chiprow")).toContainText(file.name);
  await expect(page.locator(".changeReview")).toHaveCount(0);
  expect((await answer(page, turn)).meta.proposalState).toBe("rejected");
  expect(await revisions(page, file)).toEqual([1]);
  expect(await control(page)).toEqual(["fill", "first", "second", "done"]);
});

test("Abbruch im Live-Editor kehrt zur unveränderten Kundenvorlage zurück", async ({
  page,
}) => {
  const { turn, file, original, grid } = await fillTemplate(page);
  const pane = live(page);
  await expect(
    pane.locator('[data-cell="B5"][data-changed="true"]'),
  ).toHaveText("Beispiel 2");
  await held(page, turn, "fill", "first");
  await pane.locator(".liveOfficeStop").click();
  await expect
    .poll(() => control(page))
    .toEqual(["fill", "first", "cancelled"]);
  await expect(pane).toHaveCount(0);
  await expect(finalHead(page).locator("small")).toContainText("v1");
  await expect(grid.locator('[data-cell="B4"]')).not.toContainText(
    "Beispiel 1",
  );
  await expect(button(page, "Annehmen")).toHaveCount(0);
  const stopped = await answer(page, turn);
  expect(stopped.state).toBe("stopped");
  expect(stopped.meta.liveOffice).toBeUndefined();
  expect(stopped.meta.proposal).toBeFalsy();
  expect(await revisions(page, file)).toEqual([1]);
  expect((await native(page, file, "xlsx")).equals(original)).toBe(true);
});

test("Geschlossene Live-Vorschau bleibt auch nach dem Speichern zu und lässt sich manuell öffnen", async ({
  page,
}) => {
  const turn = await ask(page, prompt("xlsx"));
  const pane = live(page);
  await expect(pane.locator(".liveOfficeGrid")).toContainText("Papier");
  await held(page, turn, "xlsx", "first");
  await pane.locator(".liveOfficeClose").click();
  await expect(pane).toHaveCount(0);
  await expect(page.locator(".liveOpen")).toBeVisible();
  await expect(page.locator(".generatedDraft")).toContainText("Papier");
  await expect(page.locator(".generatedDraft button")).toHaveCount(0);
  await control(page, "first");
  await held(page, turn, "xlsx", "second");
  await expect
    .poll(async () =>
      JSON.stringify((await answer(page, turn)).meta.liveOffice),
    )
    .toContain("Ordner");
  await expect(page.locator(".docPane:visible")).toHaveCount(0);
  await control(page, "second");
  await expect(generated(page).locator(".generatedOpen")).toBeVisible();
  await finished(page, turn);
  await expect(page.locator(".docPane:visible")).toHaveCount(0);
  await generated(page).locator(".generatedOpen").click();
  await expect(finalHead(page)).toContainText(".xlsx");
  await expect(page.locator(".workGrid")).toContainText("Stifte");
});

test("Stoppen im Chat beendet die Live-Vorschau und erzeugt keine Datei", async ({
  page,
}) => {
  const turn = await ask(page, prompt("xlsx"));
  await expect(live(page).locator(".liveOfficeGrid")).toContainText("Papier");
  await held(page, turn, "xlsx", "first");
  const [stopped] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/messages/" + turn.answer + "/stop",
    ),
    button(page, "Stoppen").click(),
  ]);
  expect(stopped.ok()).toBe(true);
  await expect
    .poll(() => control(page))
    .toEqual(["xlsx", "first", "cancelled"]);
  await expect(page.locator(".docPane:visible")).toHaveCount(0);
  const result = await answer(page, turn);
  expect(result.state).toBe("stopped");
  expect(result.meta.generated).toBeFalsy();
  await expect(generated(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Nachricht", { exact: true })).toBeVisible();
  await expect(page.locator(".docPane:visible")).toHaveCount(0);
});

test("Mobil bleibt der Stream beim Wechsel zwischen Chat und Datei erhalten", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const turn = await ask(page, prompt("xlsx"));
  const tabs = page.locator(".switch");
  const file = tabs.getByRole("button", { name: "Datei", exact: true });
  await file.click();
  const body = live(page).locator(".liveOfficeGrid");
  await expect(body).toContainText("Papier");
  await held(page, turn, "xlsx", "first");
  await tabs.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.locator(".chatPane")).toBeVisible();
  await expect(body).not.toBeVisible();
  await control(page, "first");
  await held(page, turn, "xlsx", "second");
  await file.click();
  await expect(body).toBeVisible();
  await expect(body).toContainText("Ordner");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await control(page, "second");
  await expect(finalHead(page)).toContainText(".xlsx");
  await expect(page.locator(".workGrid")).toContainText("Stifte");
  await expect(live(page)).toHaveCount(0);
});

type Shopping = { turn: Turn; file: FileRef; quantity: number };
const changeFirst = "Mach mal aus der Menge für Papier 15";
const changeSecond = "Bei Papier bitte die Menge auf 18 setzen";
const changeClosed =
  "Kannst du in der Excel die Menge für Papier auf 15 ändern?";
const editChip = (page: Page) =>
  page.locator(".chiprow").filter({ hasText: /Bearbeiten/i });

async function checkShopping(page: Page, file: FileRef, quantity: number) {
  const response = await page.request.get(
    "./api/files/" + file.id + "/view?rev=" + file.rev,
    { headers },
  );
  expect(response.ok()).toBe(true);
  const data = await response.json();
  expect(data.file.id).toBe(file.id);
  expect(data.rev).toBe(file.rev);
  expect(data.view.sheets).toHaveLength(1);
  expect(data.view.sheets[0]).toMatchObject({
    name: "Material",
    cells: {
      A1: { value: "Artikel" },
      B1: { value: "Menge" },
      A2: { value: "Papier" },
      B2: { raw: quantity, value: quantity, type: "n" },
      A3: { value: "Ordner" },
      B3: { value: 7 },
      A4: { value: "Stifte" },
      B4: { value: 3 },
    },
  });
}

async function shopping(page: Page): Promise<Shopping> {
  const turn = await ask(page, prompt("xlsx"));
  await held(page, turn, "xlsx", "first");
  await control(page, "release");
  const file = await finished(page, turn);
  await expect(finalHead(page)).toContainText(file.name);
  await expect(page.locator('.workGrid [data-cell="B2"]')).toHaveText("12");
  await checkShopping(page, file, 12);
  return { turn, file, quantity: 12 };
}

// Inspect planning and dispatch separately. Choosing an unrelated new file, a stale
// version or the original answer as parent would otherwise go unnoticed in chat.
async function followUp(
  page: Page,
  { turn, file }: Shopping,
  text: string,
  mode: "edit" | "remove" | "question",
): Promise<Turn> {
  await control(page, "reset");
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(text);
  const chip = editChip(page);
  if (mode !== "question") {
    await expect(chip).toContainText(file.name);
    if (mode === "remove") {
      await chip.getByRole("button").click();
      await expect(input).toHaveValue(text);
    }
  }
  if (mode !== "edit") await expect(chip).toHaveCount(0);
  const wait = (path: string) =>
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/" + path &&
        r.request().method() === "POST",
      { timeout: 12000 },
    );
  const [preview, sent] = await Promise.all([
    wait("plan"),
    wait("send"),
    input.press("Enter"),
  ]);
  for (const response of [preview, sent]) {
    expect(response.status()).toBe(200);
    const body = response.request().postDataJSON();
    expect(body).toMatchObject({
      text,
      chat: turn.chat,
      parent: turn.answer,
      edit: mode === "edit",
    });
    if (mode === "edit") {
      expect(body.files).toMatchObject([{ id: file.id, rev: file.rev }]);
      expect(body.files[0].anchor).toBeFalsy();
    } else if (mode === "remove") {
      expect(body.files).toEqual([]);
    }
  }
  const plan = await preview.json();
  expect(plan.generate).toBeFalsy();
  const files = plan.context.filter(
    (item: { kind: string }) => item.kind === "file",
  );
  if (mode === "edit")
    expect(files).toMatchObject([
      { id: file.id, rev: file.rev, historical: false },
    ]);
  if (mode === "remove") expect(files).toHaveLength(0);
  const next = await sent.json();
  expect(next.chat).toBe(turn.chat);
  expect(next.answers).toHaveLength(1);
  return { chat: next.chat, answer: next.answers[0] };
}

async function acceptQuantity(
  page: Page,
  previous: Shopping,
  prompt: string,
  quantity: number,
): Promise<Shopping> {
  const { file, quantity: before } = previous;
  const priorVersions = await revisions(page, file);
  const unchanged = await native(page, file, "xlsx");
  const turn = await followUp(page, previous, prompt, "edit");
  const target = "Material!B2";
  const changes = [{ target, before, value: quantity }];
  await expect
    .poll(() => control(page))
    .toEqual(["edit-v" + file.rev, "first"]);
  await expect
    .poll(async () => (await answer(page, turn)).meta.liveOffice?.changeCount)
    .toBe(1);
  await expect(
    live(page).locator('[data-cell="B2"][data-changed="true"]'),
  ).toHaveText(String(quantity));
  const pending = await answer(page, turn);
  expect(pending.state).toBe("running");
  expect(pending.meta.liveTarget).toMatchObject({ id: file.id, rev: file.rev });
  expect(pending.meta.proposal).toBeFalsy();
  expect(pending.text).toBe("");
  expect(await control(page)).toEqual(["edit-v" + file.rev, "first"]);
  await control(page, "first");

  const accept = button(page, "Annehmen");
  await expect(accept).toBeEnabled();
  await expect(
    page.locator('.workGrid:visible [data-cell="B2"].changed'),
  ).toHaveText(String(quantity));
  const final = await answer(page, turn);
  expect(final.state).toBe("done");
  expect(final.meta.generated).toBeFalsy();
  const proposal = final.meta.proposal;
  expect(proposal).toBeTruthy();
  const review = await page.request.get("./api/edits/" + proposal, { headers });
  expect(review.ok()).toBe(true);
  expect(await review.json()).toMatchObject({
    object: file.id,
    base: file.rev,
    state: "pending",
    changes,
  });
  await accept.click();
  const confirm = button(page, "Version speichern");
  await expect(confirm).toBeEnabled();
  expect(await revisions(page, file)).toEqual(priorVersions);
  expect((await native(page, file, "xlsx")).equals(unchanged)).toBe(true);
  const [saved] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/files/" + file.id + "/commit",
    ),
    confirm.click(),
  ]);
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toMatchObject({
    base: file.rev,
    proposal,
    decision: true,
    changes,
  });
  const updated = { ...file, rev: file.rev + 1 };
  expect(await saved.json()).toMatchObject({
    file: { id: file.id },
    rev: updated.rev,
  });
  await expect(finalHead(page).locator("small")).toContainText(
    "v" + updated.rev,
  );
  await expect(page.locator('.workGrid:visible [data-cell="B2"]')).toHaveText(
    String(quantity),
  );
  expect((await answer(page, turn)).meta).toMatchObject({
    proposalState: "accepted",
    acceptedRev: updated.rev,
    proposedTargets: 1,
    acceptedTargets: 1,
  });
  expect(await revisions(page, file)).toEqual([updated.rev, ...priorVersions]);
  expect((await native(page, file, "xlsx")).equals(unchanged)).toBe(true);
  await checkShopping(page, updated, quantity);
  return { turn, file: updated, quantity };
}

test("Excel-Folgeaufträge ändern dieselbe Papiermenge von 12 auf 15 und dann 18", async ({
  page,
}) => {
  const v1 = await shopping(page);
  const v2 = await acceptQuantity(page, v1, changeFirst, 15);
  const v3 = await acceptQuantity(page, v2, changeSecond, 18);
  expect(await revisions(page, v3.file)).toEqual([3, 2, 1]);
  await checkShopping(page, v1.file, 12);
  await checkShopping(page, v2.file, 15);
  await expect(generated(page)).toHaveCount(1);
});

test("Getippter Bereich mit leeren Zellen bleibt bis zur Entscheidung im Entwurf", async ({
  page,
}) => {
  const { file } = await shopping(page);
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill("Setze C3:C4 auf 21.");
  await expect(editChip(page)).toContainText("Material!C3:C4");
  const [send] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/send"),
    input.press("Enter"),
  ]);
  expect(send.ok()).toBe(true);
  expect(send.request().postDataJSON()).toMatchObject({
    edit: true,
    files: [{ id: file.id, rev: 1, anchor: "Material!C3:C4" }],
  });
  const accept = button(page, "Annehmen");
  await expect(accept).toBeEnabled();
  for (const cell of ["C3", "C4"])
    await expect(
      page.locator('.workGrid:visible [data-cell="' + cell + '"].changed'),
    ).toHaveText("21");
  expect(await revisions(page, file)).toEqual([1]);
  await accept.click();
  await button(page, "Version speichern").click();
  await expect(finalHead(page).locator("small")).toContainText("v2");
  expect(await revisions(page, file)).toEqual([2, 1]);
  await checkShopping(page, file, 12);
});

test("Bei langsamem Laden bleibt ein abgewählter Dateibezug abgewählt", async ({
  page,
}) => {
  const { turn } = await shopping(page);
  const input = page.getByLabel("Nachricht", { exact: true });
  await input.fill(changeFirst);
  await expect(editChip(page)).toBeVisible();
  const [write] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes("/api/drafts/home:") &&
        r.url().includes(turn.chat) &&
        r.request().postDataJSON()?.continueFiles === false,
    ),
    editChip(page).getByRole("button").click(),
  ]);
  expect(write.ok()).toBe(true);
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const route = "**/api/drafts/home:*" + turn.chat + "*";
  await page.route(
    route,
    async (r) => {
      await paused;
      await r.continue();
    },
    { times: 1 },
  );
  try {
    const request = page.waitForRequest(route);
    await page.reload({ waitUntil: "domcontentloaded" });
    await request;
    await expect(input).toHaveAttribute("aria-busy", "true");
    await expect(input).not.toBeEditable();
    await input.press("K");
    await expect(input).toHaveValue("");
  } finally {
    release();
  }
  await expect(input).toBeEditable();
  await expect(input).toHaveValue(changeFirst);
  await expect(editChip(page)).toHaveCount(0);
  const [sent] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/send"),
    input.press("Enter"),
  ]);
  expect(sent.ok()).toBe(true);
  expect(sent.request().postDataJSON()).toMatchObject({
    files: [],
    edit: false,
    continueFiles: false,
  });
});

test("Nicht hochgeladene Anhänge nach dem Neuladen bewusst ersetzen oder entfernen", async ({
  page,
}) => {
  const contents = Buffer.from("NiemalsInEinemEntwurf");
  const sample = {
    name: "NichtSpeichern.txt",
    mimeType: "text/plain",
    buffer: contents,
  };
  const input = page.getByLabel("Nachricht", { exact: true });
  const draft = "Bitte beantworte meine Frage zum Papier";
  await input.fill(draft);
  await page.route(
    "**/api/files",
    (r) =>
      r.fulfill({
        status: 413,
        json: { detail: "Unvollständige Beispieldatei" },
      }),
    { times: 1 },
  );
  const [write] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes("/api/drafts/home:new:base") &&
        r.request().postDataJSON().expectedFiles === 1,
    ),
    page.locator(".composer input[type=file]").first().setInputFiles(sample),
  ]);
  expect(write.ok()).toBe(true);
  const payload = write.request().postData();
  expect(payload).not.toContain("NichtSpeichern");
  expect(payload).not.toContain("NiemalsInEinemEntwurf");
  await expect(page.locator(".chiprow")).toContainText(
    "Unvollständige Beispieldatei",
  );
  await page.reload();
  await expect(input).toHaveValue(draft);
  await expect(page.locator(".chiprow")).toContainText("Nicht verfügbar");
  const requests: string[] = [];
  page.on("request", (r) => {
    if (/api\/(plan|send)$/.test(r.url())) requests.push(r.url());
  });
  await input.press("Enter");
  await expect(
    page.getByText("Unvollständige Anhänge erneut versuchen oder entfernen."),
  ).toBeVisible();
  expect(requests).toEqual([]);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    button(page, "Datei erneut auswählen").click(),
  ]);
  const [replaced] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes("/api/drafts/home:new:base") &&
        r.request().postDataJSON().files?.[0]?.rev === 1,
    ),
    chooser.setFiles(sample),
  ]);
  expect(replaced.ok()).toBe(true);
  await expect(page.locator(".chiprow")).toContainText(sample.name);
  await expect(page.locator(".editor")).toHaveCount(0);
  await expect(button(page, "Ohne diese Datei")).toHaveCount(0);
  await expect(input).toHaveValue(draft);
  expect(requests).toEqual([]);
  await page.reload();
  await expect(page.locator(".chiprow")).toContainText(sample.name);
  await expect(input).toHaveValue(draft);
  await button(page, "Entfernen " + sample.name).click();
  await expect(page.locator(".filetag")).toHaveCount(0);
  const [sent] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/send"),
    input.press("Enter"),
  ]);
  expect(sent.ok()).toBe(true);
  expect(sent.request().postDataJSON()).toMatchObject({
    files: [],
    continueFiles: false,
  });
  await expect(page.locator(".reply").last()).toContainText(
    "Die Tabelle bleibt unverändert.",
  );
});

test("Bibliothek verarbeitet nach einer fehlerhaften Datei weiter und wiederholt nur diese", async ({
  page,
  browserName,
}, info) => {
  // All browser projects share the same synthetic account and persistent library.
  const key = [browserName, info.repeatEachIndex, info.retry].join("-");
  const uploaded = "Gelungen-" + key + ".txt";
  const failed = "Wiederholen-" + key + ".txt";
  await button(page, "Bibliothek").click();
  const [dialog] = await Promise.all([
    page.waitForEvent("filechooser"),
    button(page, "Dateien hochladen").click(),
  ]);
  const received: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/files")
      received.push(r.headers().accept);
  });
  await page.route(
    "**/api/files",
    (r) =>
      r.fulfill({
        status: 413,
        json: { detail: "Bitte Testdatei erneut senden" },
      }),
    { times: 1 },
  );
  await dialog.setFiles(
    [failed, uploaded].map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Textprobe " + name),
    })),
  );
  await expect(
    page.getByText(failed + " · Bitte Testdatei erneut senden"),
  ).toBeVisible();
  await expect(page.getByText(uploaded, { exact: true })).toBeVisible();
  await expect(
    page.locator(".entry").filter({ hasText: uploaded }),
  ).toContainText("Durchsuchbar");
  await button(page, "Erneut versuchen").click();
  await expect(page.getByText(failed, { exact: true })).toBeVisible();
  await expect(page.getByText(uploaded, { exact: true })).toHaveCount(1);
  expect(received).toEqual(Array(3).fill("application/x-ndjson"));
});

test("Schneller Breitenwechsel erhält den Entwurf ohne ResizeObserver-Fehler", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const input = page.getByLabel("Nachricht", { exact: true });
  // WebKit can interpret the placeholder's white-space style while inserting
  // the first text. Check the real characters, including leading indentation.
  const snippet = "  if ready:\n    return 'a  b'\n\n  Ende ";
  await input.fill("");
  await input.fill(snippet);
  await expect(input).toHaveValue(snippet);
  await input.fill("");
  const text =
    "Wie kann ich diese beiden Dokumente inhaltlich vergleichen? ".repeat(5);
  await input.fill(text);
  for (const width of [360, 1024, 320, 1366, 360, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(input).toHaveValue(text);
    await expect(input).toBeEditable();
    await expect(button(page, "Senden")).toBeInViewport();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  }
  expect(errors).toEqual([]);
  await input.fill("");
});

async function setValue(page: Page, coord: string, value: string) {
  await page.locator('.workGrid:visible [data-cell="' + coord + '"]').click();
  const bar = page.getByLabel("Formelzeile", { exact: true });
  await bar.fill(value);
  await bar.press("Enter");
}

for (const overlap of [true, false]) {
  test(
    "Zwei Fenster · " +
      (overlap
        ? "Konflikt einzeln lösen"
        : "getrennte Änderungen zusammenführen"),
    async ({ page }) => {
      const { file } = await shopping(page);
      const other = await page.context().newPage();
      try {
        await other.goto(page.url());
        await generated(other).locator(".generatedOpen").click();
        await expect(finalHead(other)).toContainText(file.name);
        await setValue(other, "B2", "16");
        await expect(finalHead(other)).toContainText("Entwurf gesichert");
        await setValue(page, overlap ? "B2" : "B3", "20");
        await expect(finalHead(page)).toContainText("Konflikt");
        const compare = button(
          page,
          "Änderungen vergleichen und zusammenführen",
        );
        await compare.click();
        const dialog = page.getByRole("dialog", {
          name: "Änderungen zusammenführen",
        });
        await expect(dialog).toContainText("Material!B2");
        await expect(dialog).toContainText("16");
        await expect(dialog).toContainText("20");
        const combine = button(page, "Als Entwurf zusammenführen");
        if (overlap) {
          await expect(combine).toBeDisabled();
          await dialog.getByRole("radio", { name: /Meine Änderung/ }).check();
        } else {
          await expect(dialog).toContainText("Material!B3");
          await expect(dialog.getByRole("radio")).toHaveCount(0);
        }
        await expect(combine).toBeEnabled();
        await combine.click();
        await expect(dialog).toHaveCount(0);
        await expect(finalHead(page)).toContainText("Entwurf gesichert");
        expect(await revisions(page, file)).toEqual([1]);
        await checkShopping(page, file, 12);
        await button(page, "Speichern").click();
        await button(page, "Version speichern").click();
        await expect(finalHead(page)).toContainText("v2");
        await expect(
          page.locator('.workGrid:visible [data-cell="B2"]'),
        ).toHaveText(overlap ? "20" : "16");
        await expect(
          page.locator('.workGrid:visible [data-cell="B3"]'),
        ).toHaveText(overlap ? "7" : "20");
        expect(await revisions(page, file)).toEqual([2, 1]);
        await checkShopping(page, file, 12);
        await button(other, "Speichern").click();
        await button(other, "Version speichern").click();
        await expect(
          button(other, "Aktuellen Stand öffnen · v2"),
        ).toBeVisible();
        expect(await revisions(page, file)).toEqual([2, 1]);
      } finally {
        await other.close();
      }
    },
  );
}

test("Formatierung per Folgeprompt und danach weiter in derselben Excel-Datei arbeiten", async ({
  page,
}) => {
  const v1 = await shopping(page);
  await button(page, "Datei schließen").click();
  const turn = await followUp(page, v1, "Mach die Formatierung schön", "edit");
  const accept = button(page, "Annehmen");
  await expect(accept).toBeEnabled();
  const file = { ...v1.file, rev: 2 };
  await expect(page.locator('.workGrid:visible [data-cell="B2"]')).toHaveText(
    "12",
  );
  await expect(page.locator('.workGrid:visible [data-cell="A1"]')).toHaveCSS(
    "background-color",
    "rgb(20, 84, 64)",
  );
  await accept.click();
  await expect(
    page.locator('[role="dialog"] .designSummary:visible'),
  ).toContainText("Grün");
  await button(page, "Version speichern").click();
  await expect(finalHead(page).locator("small")).toContainText("v2");
  await checkShopping(page, file, 12);
  await acceptQuantity(page, { file, turn, quantity: 12 }, changeSecond, 18);
  await expect(page.locator('.workGrid:visible [data-cell="A1"]')).toHaveCSS(
    "background-color",
    "rgb(20, 84, 64)",
  );
});

for (const width of [1440, 360]) {
  test(
    "Bereich gestalten · lokale Vorschau und gespeicherte Auswahl bei " + width,
    async ({ page }, info) => {
      const { file } = await shopping(page);
      await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      const range = page.getByLabel("Zelladresse", { exact: true });
      if (!(await range.isVisible())) await button(page, "Datei").click();
      await range.fill("A2:B2");
      await range.press("Enter");
      await expect(page.locator(".docPane footer:visible")).toContainText(
        "Material!A2:B2",
      );
      const grid = page.locator(".workGrid:visible");
      const first = grid.locator('[data-cell="A2"]');
      const neighbor = grid.locator('[data-cell="A3"]');
      const before = await neighbor.evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      );
      await control(page, "reset");
      await button(page, "Aktionen zur Auswahl").click();
      await page.getByRole("menuitem", { name: "Gestaltung wählen" }).click();
      const dialog = page.getByRole("dialog", { name: "Gestaltung" });
      await expect(dialog.getByLabel("Anwenden auf")).toHaveValue(
        "Material!A2:B2",
      );
      await dialog.getByRole("radio", { name: "Violett" }).check();
      await expect(button(page, "Vorschau erstellen")).toBeInViewport();
      await audit(page, "Gestaltung " + width);
      await page.screenshot({ path: info.outputPath("palette.png") });
      await button(page, "Vorschau erstellen").click();
      await expect(first).toHaveCSS("background-color", "rgb(80, 47, 134)");
      await expect(neighbor).toHaveCSS("background-color", before);
      await expect(finalHead(page)).toContainText("Entwurf gesichert");
      expect(await revisions(page, file)).toEqual([1]);
      await button(page, "Rückgängig").click();
      await expect(first).not.toHaveCSS("background-color", "rgb(80, 47, 134)");
      await button(page, "Wiederholen").click();
      await expect(first).toHaveCSS("background-color", "rgb(80, 47, 134)");
      await button(page, "Speichern").click();
      await expect(
        page.locator('[role="dialog"] .designSummary:visible'),
      ).toContainText("Violett · Material!A2:B2");
      await button(page, "Version speichern").click();
      await expect(finalHead(page)).toContainText("v2");
      await expect(first).toHaveCSS("background-color", "rgb(80, 47, 134)");
      await expect(neighbor).toHaveCSS("background-color", before);
      await expect(grid.locator('[data-cell="B2"]')).toHaveText("12");
      expect(await revisions(page, file)).toEqual([2, 1]);
      expect(await control(page)).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath("selected.png") });
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "Bedingte Formatierung · Arbeitsauftrag im Chat bei " + width,
    async ({ page }, info) => {
      const { file } = await shopping(page);
      await control(page, "reset");
      await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      const address = page.getByLabel("Zelladresse", { exact: true });
      if (!(await address.isVisible())) await button(page, "Datei").click();
      await address.fill("B2:B4");
      await address.press("Enter");
      await expect(page.locator(".docPane footer:visible")).toContainText(
        "Material!B2:B4",
      );
      const input = page.getByLabel("Nachricht", { exact: true });
      if (width === 360) {
        await button(page, "Aktionen zur Auswahl").click();
        await page
          .getByRole("menuitem", { name: "Auswahl mit KI gestalten" })
          .click();
        await expect(input).toHaveValue("Gestalte nur die markierte Auswahl.");
      }
      await input.fill(
        "Hebe nur Werte über 7,50 im markierten Bereich grün hervor.",
      );
      await expect(page.locator(".chiprow")).toContainText("Material!B2:B4");
      await input.press("Enter");
      const accept = button(page, "Annehmen");
      if (
        width === 360 &&
        !(await accept.isVisible()) &&
        (await button(page, "Datei").isVisible())
      )
        await button(page, "Datei").click();
      await expect(accept).toBeEnabled();
      const review = page.locator(".changeReview:visible");
      if (!(await review.isVisible()))
        await button(page, "Änderungen (1)").click();
      await expect(review).toContainText(
        "Bedingte Formatierung · > 7,5 · Grün",
      );
      await audit(page, "Regel im Vergleich " + width);
      await page.screenshot({
        path: info.outputPath("rule-review-" + width + ".png"),
      });
      const choice = review.getByRole("checkbox", { name: "Material!B2:B4" });
      await choice.uncheck();
      await expect(accept).toBeDisabled();
      await choice.check();
      await expect(accept).toBeEnabled();
      await button(page, "Im Dokument ansehen").click();
      const grid = page.locator(".workGrid:visible");
      const cell = (key: string) => grid.locator('[data-cell="' + key + '"]');
      await expect(cell("B2")).toHaveCSS(
        "background-color",
        "rgb(214, 239, 223)",
      );
      await expect(cell("B3")).not.toHaveAttribute("data-conditional");
      expect(await revisions(page, file)).toEqual([1]);
      await audit(page, "Regelvorschlag " + width);
      await page.screenshot({
        path: info.outputPath("rule-proposal-" + width + ".png"),
      });
      if (width === 360) {
        await button(page, "Verwerfen").click();
        await expect(accept).toHaveCount(0);
        await expect(cell("B2")).not.toHaveAttribute("data-conditional");
        expect(await revisions(page, file)).toEqual([1]);
        return;
      }
      await accept.click();
      await expect(page.getByRole("dialog")).toContainText("> 7,5 · Grün");
      await button(page, "Version speichern").click();
      await expect(finalHead(page)).toContainText("v2");
      expect(await revisions(page, file)).toEqual([2, 1]);
      await setValue(page, "B3", "9");
      await expect(cell("B3")).toHaveCSS(
        "background-color",
        "rgb(214, 239, 223)",
      );
      await expect(finalHead(page)).toContainText("Entwurf gesichert");
    },
  );
}

for (const width of [1440, 360]) {
  test(
    "Bedingte Formatierung · Werte, Regel und Rücknahme bei " + width,
    async ({ page }, info) => {
      const { file } = await shopping(page);
      await control(page, "reset");
      await page.setViewportSize({ width, height: width === 360 ? 800 : 900 });
      const address = page.getByLabel("Zelladresse", { exact: true });
      if (!(await address.isVisible())) await button(page, "Datei").click();
      const grid = page.locator(".workGrid:visible");
      const cell = (key: string) => grid.locator('[data-cell="' + key + '"]');
      await address.fill("B2:B4");
      await address.press("Enter");
      const dialog = page.getByRole("dialog", {
        name: "Bedingte Formatierung",
      });
      async function rules() {
        const format = grid.getByRole("button", {
          name: "Format",
          exact: true,
        });
        if (!(await format.isVisible()))
          await button(page, "Tabellenwerkzeuge").click();
        await format.click();
        await page
          .getByRole("menuitem", { name: "Bedingte Formatierung" })
          .click();
        await expect(dialog).toContainText("Material!B2:B4");
      }
      await rules();
      const threshold = dialog.getByLabel("Schwellenwert");
      await threshold.fill("=1+2");
      await expect(button(page, "Vorschau erstellen")).toBeDisabled();
      await threshold.fill("7,50");
      await dialog.getByRole("radio", { name: "Grün" }).check();
      await expect(dialog.getByRole("status")).toContainText("1 Treffer · B2");
      await threshold.fill("150");
      await expect(dialog.getByRole("status")).toContainText("0 Treffer");
      await threshold.fill("7,50");
      await expect(button(page, "Vorschau erstellen")).toBeInViewport();
      expect(
        await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth),
      ).toBe(true);
      await audit(page, "Bedingte Formatierung " + width);
      await page.screenshot({ path: info.outputPath("rule.png") });
      await button(page, "Vorschau erstellen").click();
      await expect(cell("B2")).toHaveCSS(
        "background-color",
        "rgb(214, 239, 223)",
      );
      await expect(cell("B3")).not.toHaveAttribute("data-conditional");
      await expect(finalHead(page)).toContainText("Entwurf gesichert");
      await button(page, "Speichern").click();
      await expect(page.getByRole("dialog")).toContainText("> 7,5 · Grün");
      await button(page, "Version speichern").click();
      await expect(finalHead(page)).toContainText("v2");
      await setValue(page, "B3", "9");
      await expect(cell("B3")).toHaveCSS(
        "background-color",
        "rgb(214, 239, 223)",
      );
      await expect(cell("B4")).not.toHaveAttribute("data-conditional");
      await expect(finalHead(page)).toContainText("Entwurf gesichert");
      await rules();
      await expect(dialog).toContainText("2 Treffer");
      const ruleList = dialog.getByRole("combobox", {
        name: "Regel",
        exact: true,
      });
      await ruleList.selectOption("-1");
      await expect(dialog.getByRole("alert")).toContainText(
        "überschneidet sich",
      );
      await expect(button(page, "Vorschau erstellen")).toBeDisabled();
      await ruleList.selectOption("0");
      await dialog.getByLabel("Zellwert").selectOption("<");
      await expect(dialog.getByRole("status")).toContainText("1 Treffer · B4");
      await dialog.getByRole("radio", { name: "Blau" }).check();
      await button(page, "Vorschau erstellen").click();
      await expect(cell("B4")).toHaveCSS(
        "background-color",
        "rgb(217, 232, 250)",
      );
      await expect(cell("B2")).not.toHaveAttribute("data-conditional");
      await rules();
      await button(page, "Regel entfernen").click();
      await expect(grid.locator("[data-conditional]")).toHaveCount(0);
      await button(page, "Rückgängig").click();
      await expect(cell("B4")).toHaveAttribute("data-conditional", "1");
      await button(page, "Speichern").click();
      await button(page, "Version speichern").click();
      await expect(finalHead(page)).toContainText("v3");
      await expect(cell("B3")).toHaveText("9");
      expect(await revisions(page, file)).toEqual([3, 2, 1]);
      expect(await control(page)).toEqual([]);
    },
  );
}

test("Bereich gestalten · mit KI nur das markierte Wort hervorheben", async ({
  page,
}, info) => {
  await control(page, "release");
  const file = await finished(page, await ask(page, prompt("docx")));
  const paragraph = page
    .locator(".docPane .paragraph")
    .filter({ hasText: "Pavillon aufstellen" });
  await paragraph.click();
  const field = page.locator(".docPane .paragraph.selected textarea");
  await field.press("End");
  await field.press("Control+Shift+ArrowLeft");
  await button(page, "Aktionen zur Auswahl").click();
  await page
    .getByRole("menuitem", { name: "Auswahl mit KI gestalten" })
    .click();
  const input = page.getByLabel("Nachricht", { exact: true });
  await expect(input).toHaveValue("Gestalte nur die markierte Auswahl.");
  await expect(page.locator(".chiprow")).toContainText(/P\d+ · \d+–\d+/);
  expect(await revisions(page, file)).toEqual([1]);
  await input.press("Enter");
  await expect(button(page, "Annehmen")).toBeEnabled();
  await button(page, "Im Dokument ansehen").click();
  await expect(paragraph.locator("mark")).toHaveText("aufstellen");
  await expect(paragraph.locator("mark")).toHaveCSS(
    "background-color",
    "rgb(237, 248, 242)",
  );
  await page.screenshot({ path: info.outputPath("word-selection.png") });
  await button(page, "Annehmen").click();
  await expect(
    page.locator('[role="dialog"] .designSummary:visible'),
  ).toContainText(/Grün · P\d+ · \d+–\d+/);
  await button(page, "Version speichern").click();
  await expect(finalHead(page)).toContainText("v2");
  expect(await revisions(page, file)).toEqual([2, 1]);
  await expect(page.locator(".docPane .editor:visible")).toContainText(
    "Pavillon aufstellen",
  );
});

test("Eine ausdrücklich genannte, gerade geschlossene Excel-Datei bleibt das Ziel", async ({
  page,
}) => {
  const v1 = await shopping(page);
  await button(page, "Datei schließen").click();
  await expect(page.locator(".docPane:visible")).toHaveCount(0);
  await expect(generated(page)).toBeVisible();
  const v2 = await acceptQuantity(page, v1, changeClosed, 15);
  await button(page, "Datei schließen").click();
  await expect(page.locator(".docPane:visible")).toHaveCount(0);
  await acceptQuantity(page, v2, changeSecond, 18);
  await expect(generated(page)).toHaveCount(1);
});

for (const [mode, description, text] of [
  [
    "remove",
    "Entfernter Bearbeiten-Chip lässt den Auftrag als normale Nachricht senden",
    changeFirst,
  ],
  [
    "question",
    "Eine Verständnisfrage löst keine Tabellenänderung aus",
    "Wie kann ich die Menge für Papier ändern?",
  ],
] as const) {
  test(description, async ({ page }) => {
    const v1 = await shopping(page);
    const turn = await followUp(page, v1, text, mode);
    await expect(page.locator(".reply").last()).toContainText(
      "Die Tabelle bleibt unverändert.",
    );
    const result = await answer(page, turn);
    expect(result.state).toBe("done");
    expect(result.meta.edit).toBe(false);
    expect(result.meta.proposal).toBeFalsy();
    expect(result.meta.generated).toBeFalsy();
    expect(await control(page)).toEqual(["read", "done"]);
    await expect(button(page, "Annehmen")).toHaveCount(0);
    await expect(live(page)).toHaveCount(0);
    await expect(generated(page)).toHaveCount(1);
    expect(await revisions(page, v1.file)).toEqual([1]);
    await checkShopping(page, v1.file, 12);
  });
}

async function draftFor(page: Page, file: FileRef) {
  const response = await page.request.get("./api/drafts/edit:" + file.id, {
    headers,
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

test("Schreibpause · Zellwert bleibt während der Eingabe erhalten, Escape stellt ihn wieder her", async ({
  page,
}) => {
  const { file } = await shopping(page);
  const cell = page.locator('.workGrid [data-cell="B2"]');
  await cell.click();
  const bar = page.getByLabel("Formelzeile", { exact: true });
  await bar.fill("2");
  await expect(cell).toHaveText("2");
  await expect(bar).toBeFocused();
  await bar.press("End");
  await bar.press("4");
  await expect(cell).toHaveText("24");
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  expect((await draftFor(page, file)).changes).toEqual([
    { target: "Material!B2", value: "24" },
  ]);
  await expect(bar).toBeFocused();
  await bar.press("Escape");
  await expect(cell).toHaveText("12");
  await expect.poll(() => draftFor(page, file)).toEqual({});
  await cell.dblclick();
  const input = page.getByLabel("Zellwert", { exact: true });
  await input.fill("27");
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  await expect(input).toBeFocused();
  await page.reload();
  await generated(page).locator(".generatedOpen").click();
  await expect(cell).toHaveText("27");
  expect(await revisions(page, file)).toEqual([1]);
  await button(page, "Rückgängig").click();
  await expect(cell).toHaveText("12");
  await expect.poll(() => draftFor(page, file)).toEqual({});
});

test("Schreibpause · eine verlorene Speicherantwort wird mit dem Server abgeglichen", async ({
  page,
}) => {
  const { file } = await shopping(page);
  let lost = 0;
  let writes = 0;
  await page.route("**/api/drafts/edit:*", async (route) => {
    if (route.request().method() === "PUT" && ++writes === 1) {
      const result = await route.fetch();
      expect(result.ok()).toBe(true);
      lost++;
      return route.abort("connectionreset");
    }
    await route.continue();
  });
  const cell = page.locator('.workGrid [data-cell="B2"]');
  await cell.click();
  const field = page.getByLabel("Formelzeile", { exact: true });
  await field.fill("23");
  await expect(cell).toHaveText("23");
  await expect(page.locator(".docPane")).toContainText(
    "Die Verbindung wurde unterbrochen",
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  expect(lost).toBe(1);
  expect(writes).toBe(2);
  await field.fill("25");
  await expect(cell).toHaveText("25");
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  expect((await draftFor(page, file)).changes).toEqual([
    { target: "Material!B2", value: "25" },
  ]);
  expect(await revisions(page, file)).toEqual([1]);
});

for (const fmt of ["docx", "pptx"] as const) {
  test(
    "Schreibpause · " +
      fmt +
      " sichert fokussiertes Feld ohne Sprung oder neue Version",
    async ({ page }) => {
      await control(page, "release");
      const file = await finished(page, await ask(page, prompt(fmt)));
      const pane = page.locator(".docPane .editor:visible");
      const word = fmt === "docx";
      if (word)
        await pane
          .locator(".paragraph")
          .filter({ hasText: "Pavillon aufstellen" })
          .click();
      const area = word
        ? pane.locator(".paragraph.selected textarea")
        : pane.getByLabel("Notizen", { exact: true });
      const original = await area.inputValue();
      const first = "Zuerst den Tisch decken.";
      await area.fill(first);
      // Ctrl+Right lands before the space on Linux and after it on Windows.
      // Place the caret at the same text boundary before checking autosave.
      const position = first.indexOf("den Tisch");
      const caret = () =>
        area.evaluate((e: HTMLTextAreaElement) => e.selectionStart);
      await area.press("Home");
      for (let i = 0; i < position; i++) await area.press("ArrowRight");
      expect(await caret()).toBe(position);
      await expect(finalHead(page)).toContainText("Entwurf gesichert");
      await expect(area).toBeFocused();
      expect(await caret()).toBe(position);
      // The success label for the first draft must not reappear between the
      // typing timer and the second PUT, even for one intermediate render.
      const head = finalHead(page);
      let release!: () => void;
      const pause = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/api/drafts/edit:*", async (route) => {
        if (route.request().method() === "PUT") await pause;
        await route.continue();
      });
      await head.evaluate((el) => {
        const status = el.querySelector('[role="status"]')!;
        let changed = false;
        const observer = new MutationObserver((records) => {
          for (const r of records) {
            const before =
              r.oldValue ??
              Array.from(r.removedNodes, (n) => n.textContent).join("");
            if (changed && before.includes("Entwurf gesichert"))
              el.setAttribute("data-early-save", "true");
            if (before.includes("Eingabe")) changed = true;
          }
          if (changed && status.textContent?.includes("Entwurf gesichert"))
            el.setAttribute("data-early-save", "true");
        });
        observer.observe(status, {
          subtree: true,
          childList: true,
          characterData: true,
          characterDataOldValue: true,
        });
        el.addEventListener("end-save-check", () => observer.disconnect(), {
          once: true,
        });
      });
      try {
        await area.pressSequentially("schon ");
        await expect(head).toContainText("Speichert");
        expect(await head.getAttribute("data-early-save")).toBeNull();
        expect((await draftFor(page, file)).changes[0].value).toBe(first);
      } finally {
        await head.dispatchEvent("end-save-check");
        release();
      }
      await expect(finalHead(page)).toContainText("Entwurf gesichert");
      const saved = await draftFor(page, file);
      expect(saved.changes).toHaveLength(1);
      expect(saved.changes[0].value).toBe("Zuerst schon den Tisch decken.");
      await expect(area).toBeFocused();
      expect(await revisions(page, file)).toEqual([1]);
      await area.press("Escape");
      await expect(area).toHaveValue(original);
      await expect.poll(() => draftFor(page, file)).toEqual({});
    },
  );
}

for (const mine of [true, false]) {
  test(
    "Chatentwürfe · zweites Fenster erkennt den Konflikt und behält " +
      (mine ? "eigene Fassung" : "Serverfassung"),
    async ({ page }) => {
      const second = await page.context().newPage();
      try {
        await second.goto(page.url());
        const composer = (p: Page) =>
          p.getByLabel("Nachricht", { exact: true });
        await expect(composer(second)).toBeEditable();
        const save = (p: Page) =>
          p.waitForResponse(
            (r) =>
              r.request().method() === "PUT" &&
              r.url().includes("api/drafts/home:new:base"),
          );
        let first = save(page);
        await composer(page).fill("Im ersten Fenster geschrieben");
        expect((await first).ok()).toBe(true);
        const rejected = save(second);
        await composer(second).fill("Zweites Fenster bleibt lesbar");
        expect((await rejected).status()).toBe(409);
        await expect(composer(second)).toHaveValue(
          "Zweites Fenster bleibt lesbar",
        );
        await button(second, "Entwürfe vergleichen").click();
        const dialog = second.getByRole("dialog", {
          name: "Entwürfe vergleichen",
        });
        await expect(dialog).toContainText("Im ersten Fenster geschrieben");
        await expect(dialog).toContainText("Zweites Fenster bleibt lesbar");
        const next = mine ? save(second) : null;
        await dialog
          .getByRole("button", {
            name: mine
              ? "Meine Fassung sichern"
              : "Gesicherte Fassung übernehmen",
          })
          .click();
        if (next) expect((await next).ok()).toBe(true);
        const text = mine
          ? "Zweites Fenster bleibt lesbar"
          : "Im ersten Fenster geschrieben";
        await expect(composer(second)).toHaveValue(text);
        await expect(second.locator(".draftNotice")).toHaveCount(0);
        await page.reload();
        await expect(composer(page)).toHaveValue(text);
        first = save(page);
        await composer(page).fill("");
        expect((await first).ok()).toBe(true);
        await expect(generated(page)).toHaveCount(0);
      } finally {
        await second.close();
      }
    },
  );
}

test("Chatentwürfe · Verbindung kommt zurück, nur letzter Text wird gesichert", async ({
  page,
}) => {
  const field = page.getByLabel("Nachricht", { exact: true });
  let sent = 0;
  let puts = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/send")) sent++;
  });
  await page.route("**/api/drafts/home:new:base*", async (route) => {
    if (route.request().method() === "PUT" && ++puts === 1)
      return route.abort("connectionreset");
    return route.continue();
  });
  await field.fill("Verbindung unterbrochen");
  await expect(page.locator(".draftNotice")).toContainText(
    "noch nicht gesichert",
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(".draftNotice")).toHaveCount(0);
  expect(puts).toBe(2);
  expect(sent).toBe(0);
  await page.reload();
  await expect(field).toHaveValue("Verbindung unterbrochen");
  const reset = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      r.url().includes("api/drafts/home:new:base"),
  );
  await field.fill("");
  expect((await reset).ok()).toBe(true);
});

const costRequest =
  "Erzeuge eine Datei „Kosten.xlsx“ mit dem Blatt „Planung“. Spalten A bis D sind Posten, Menge, " +
  "Einzelpreis und Gesamt. Trage Server mit 2 × 1.200 €, Speicher mit 4 × 150 € und Netzwerk mit " +
  "1 × 300 € ein. D2 bis D4 enthalten jeweils Menge mal Einzelpreis, D5 summiert D2 bis D4. " +
  "Ein zweites Blatt „Bericht“ verweist auf D5. Ein Säulendiagramm verwendet die drei Einzelposten.";
const moreCosts =
  "Füge zwei weitere Positionen hinzu. Kabel mit Menge 3 und Einzelpreis 12, Maus mit Menge 5 und Einzelpreis 20.";

for (const width of [1440, 390]) {
  test(
    "Rechentabelle · Summen und Diagramm entstehen live bei " + width + " px",
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 850 });
      const turn = await ask(page, costRequest);
      const pane = live(page);
      const line = pane.locator(".liveCalculation");
      const bars = pane.locator(".liveSheetPlot");
      const currentCell = pane.locator('td[data-live-latest="true"]');
      const open = async () => {
        if (width < 700)
          await page
            .locator(".switch")
            .getByRole("button", { name: "Datei", exact: true })
            .click();
      };
      await held(page, turn, "xlsx", "first");
      await open();
      await expect(line.locator("strong")).toHaveText("3.000,00 €");
      // The editor is ready for the live-to-saved transition, but no
      // document is mounted or exposed until the server returns the file.
      const editors = page.locator(".docPane .docContainer");
      await expect(editors).toBeAttached();
      await expect(editors).toBeHidden();
      await expect(editors.locator(".docInstance")).toHaveCount(0);
      await expect(currentCell).toHaveAttribute("data-cell", "D4");
      await expect(currentCell).toHaveText("3.000,00 €");
      await expect(line).toContainText("=SUM(D2:D3)");
      await expect(line).toContainText("Bericht!B1");
      await expect(bars).toContainText("Server");
      await expect(bars).toContainText("Speicher");
      await control(page, "first");
      await held(page, turn, "xlsx", "second");
      await expect(line.locator("strong")).toHaveText("3.300,00 €");
      await expect(currentCell).toHaveAttribute("data-cell", "D5");
      await expect(currentCell).toHaveText("3.300,00 €");
      await expect(bars).toContainText("Netzwerk");
      await expect(bars).toBeVisible();
      await expect(bars).toHaveAttribute("data-direction", "col");
      for (const address of ["A4", "D4", "D5"]) {
        const element = pane.locator('[data-cell="' + address + '"]');
        await expect(element).toBeInViewport({ ratio: 0.99 });
        expect(
          await element.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      }
      await page.screenshot({
        path: ".local/liveoffice/calculated-" + width + ".png",
        animations: "disabled",
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await control(page, "second");
      const file = await finished(page, turn);
      expect(file.name).toBe("Kosten.xlsx");
      if (width >= 700)
        await expect(page.locator(".generatedSummary")).toContainText(
          "3 Posten ergeben zusammen 3.300,00 €",
        );
      await expect(finalHead(page)).toContainText("Kosten.xlsx");
      await expect(editors).toBeVisible();
      await expect(editors.locator(".docInstance")).toHaveCount(1);
      const original = await native(page, file, "xlsx");
      const grid = page.locator(".docPane .workGrid:visible");
      await expect(grid.locator('[data-cell="D5"]')).toContainText("3.300");
      await grid.locator('[data-cell="C3"]').click();
      const links = button(page, "Zellbezüge anzeigen");
      await links.click();
      const item = (text: string) =>
        page.getByRole("menuitem", { name: new RegExp("^" + text) });
      await expect(item("Planung!D3")).toContainText("600,00");
      await expect(item("Planung!D5")).toContainText("3.300,00");
      await expect(item("Bericht!B1")).toBeInViewport();
      await page.screenshot({
        path: ".local/liveoffice/formula-" + width + ".png",
        animations: "disabled",
      });
      await item("Bericht!B1").click();
      const bar = page.getByLabel("Formelzeile", { exact: true });
      await expect(bar).toHaveValue("=Planung!D5");
      await links.click();
      await item("Rechenweg anzeigen").click();
      const steps = page.getByRole("dialog", { name: "Rechenweg" });
      await expect(steps.locator(".formulaRoot")).toContainText("Bericht!B1");
      await steps
        .getByRole("button", { name: "Eingaben von Planung!D5" })
        .click();
      await expect(steps.locator("li")).toHaveCount(3);
      await expect(steps.locator(".formulaRoot")).toContainText("=SUM(D2:D4)");
      await expect(steps.locator("li").nth(1)).toContainText("600,00");
      await expect(steps.locator("li").nth(1)).toContainText("=B3*C3");
      expect(await steps.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(
        true,
      );
      await audit(page, "Rechenweg " + width);
      await page.screenshot({
        path: info.outputPath("calculation-" + width + ".png"),
      });
      await steps
        .getByRole("button", { name: "Eingaben von Planung!D3" })
        .click();
      await expect(steps.locator("li")).toHaveCount(2);
      await expect(steps.locator("li").last()).toContainText("150,00");
      await steps
        .getByRole("button", { name: "Planung!C3", exact: true })
        .click();
      await expect(grid.locator('[data-cell="C3"]')).toBeFocused();
      await links.click();
      await item("Bericht!B1").click();
      await links.click();
      await item("Planung!D5").click();
      await expect(bar).toHaveValue("=SUM(D2:D4)");
      await links.click();
      await item("Planung!D2:D4").click();
      await expect(page.getByLabel("Zelladresse", { exact: true })).toHaveValue(
        "D2:D4",
      );
      await grid.locator('[data-cell="D3"]').click();
      await links.press("Enter");
      await expect(item("Planung!C3")).toContainText("150,00");
      await expect(item("Planung!B3")).toContainText("4");
      await page.keyboard.press("Escape");
      await expect(links).toBeFocused();
      expect(await control(page)).toEqual(["xlsx", "first", "second", "done"]);
      if (width < 700) return;
      await button(page, "Datei schließen").click();
      await control(page, "reset");
      const input = page.getByLabel("Nachricht", { exact: true });
      await input.fill(moreCosts);
      await expect(editChip(page)).toContainText(file.name);
      const edit = await ask(page, moreCosts);
      await expect.poll(() => control(page)).toEqual(["fill", "first"]);
      await expect(line.locator("strong")).toHaveText("3.336,00 €");
      await expect(line).toContainText("=SUM(D2:D5)");
      await control(page, "first");
      await expect(line.locator("strong")).toHaveText("3.436,00 €");
      await expect(line).toContainText("=SUM(D2:D6)");
      await expect(bars).toContainText("Maus");
      expect(await revisions(page, file)).toEqual([1]);
      await page.screenshot({
        path: ".local/liveoffice/calculated-append.png",
        animations: "disabled",
      });
      await control(page, "second");
      await expect(button(page, "Annehmen")).toBeEnabled();
      expect((await answer(page, edit)).meta.proposal).toBeTruthy();
      await expect(grid.locator('[data-cell="D7"]')).toContainText("3.436");
      await button(page, "Annehmen").click();
      await expect(button(page, "Version speichern")).toBeEnabled();
      expect(await revisions(page, file)).toEqual([1]);
      await button(page, "Version speichern").click();
      await expect(finalHead(page)).toContainText("v2");
      expect(await revisions(page, file)).toEqual([2, 1]);
      expect((await native(page, file, "xlsx")).equals(original)).toBe(true);
      expect(
        (await native(page, { ...file, rev: 2 }, "xlsx")).equals(original),
      ).toBe(false);
      await expect(grid.locator('[data-cell="D7"]')).toContainText("3.436");
      await button(page, "Datei schließen").click();
      await control(page, "reset");
      const question = await ask(
        page,
        "Warum sind das in der Tabelle 136 Euro mehr?",
      );
      await expect.poll(() => control(page)).toEqual(["read", "done"]);
      expect((await answer(page, question)).meta.proposal).toBeFalsy();
      expect(await revisions(page, file)).toEqual([2, 1]);
    },
  );
}

test("Rechentabelle · eigener Anhang bleibt nach der Frage geschlossen und bei Änderung eindeutig", async ({
  page,
}) => {
  await addChatFiles(page, "tests/fixtures/Kosten.xlsx");
  await attachedInChat(page, "Kosten.xlsx");
  const read = await ask(
    page,
    "Wie hoch ist der Speicherpreis in der Tabelle?",
  );
  await expect.poll(() => control(page)).toEqual(["inspect", "done"]);
  await expect.poll(async () => (await answer(page, read)).state).toBe("done");
  await expect(page.locator(".docPane")).toHaveCount(0);
  await control(page, "reset");
  const secondRead = await ask(page, "Was ist der Speicherpreis in Euro?");
  await expect.poll(() => control(page)).toEqual(["inspect", "done"]);
  await expect
    .poll(async () => (await answer(page, secondRead)).state)
    .toBe("done");
  await expect(page.locator(".docPane")).toHaveCount(0);
  const input = page.getByLabel("Nachricht", { exact: true });
  const prompt =
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.";
  await input.fill(prompt);
  await expect(editChip(page)).toContainText("Kosten.xlsx");
  await expect(page.locator(".docPane")).toHaveCount(0);
  await control(page, "reset");
  const turn = await ask(page, prompt);
  await expect.poll(() => control(page)).toEqual(["revise", "done"]);
  await expect(button(page, "Annehmen")).toBeEnabled();
  const result = await answer(page, turn);
  const source = (await answer(page, read)).meta.context.find(
    (r: { kind: string }) => r.kind === "file",
  );
  expect(result.meta.edit).toBe(true);
  const proposal = await page.request.get(
    "./api/edits/" + result.meta.proposal,
    { headers },
  );
  expect(proposal.ok()).toBe(true);
  expect(await proposal.json()).toMatchObject({
    object: source.id,
    base: 1,
    changes: [{ target: "Planung!C3", before: 150, value: 165 }],
  });
  const file = { id: source.id, name: "Kosten.xlsx", rev: 1 };
  expect(await revisions(page, file)).toEqual([1]);
  const review = page.locator(".changeReview");
  await expect(review.locator(".diff")).toHaveCount(4);
  await expect(review).toContainText("3360");
  await expect(review).toContainText("Bericht!B1");
  await button(page, "Annehmen").click();
  await button(page, "Version speichern").click();
  await expect(finalHead(page)).toContainText("v2");
  expect(await revisions(page, file)).toEqual([2, 1]);
  await expect(page.locator(".workGrid [data-cell='D5']")).toContainText(
    "3.360",
  );
  await button(page, "Datei schließen").click();
  await input.fill("Ändere die Menge für Speicher auf 5.");
  await expect(editChip(page)).toContainText("Kosten.xlsx");
  await editChip(page).getByRole("button").click();
  await expect(editChip(page)).toHaveCount(0);
  expect(await control(page)).toEqual(["revise", "done"]);
});

test("Zwischenablage · Zellblock, Formelschutz und Rückgängig bis zur gespeicherten Arbeitsmappe", async ({
  page,
}) => {
  const turn = await ask(page, costRequest);
  await held(page, turn, "xlsx", "first");
  await control(page, "release");
  const file = await finished(page, turn);
  const cell = (pos: string) =>
    page.locator('.workGrid [data-cell="' + pos + '"]');
  await expect(cell("D5")).toContainText("3.300");
  const clipboard = async (pos: string, block?: string) => {
    const target = cell(pos);
    if (block !== undefined) await target.click();
    return target.evaluate((el, text) => {
      const event = new ClipboardEvent(text === undefined ? "copy" : "paste", {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      });
      // Firefox creates its own DataTransfer for a synthetic ClipboardEvent.
      // Write and inspect the same payload the page actually receives.
      const data = event.clipboardData!;
      if (text !== undefined) data.setData("text/plain", text);
      el.dispatchEvent(event);
      return data.getData("text/plain");
    }, block);
  };
  await clipboard("B2", "3\t1000\t9000");
  await expect(page.getByText(/D2 enthält eine Formel/).first()).toBeVisible();
  await expect(cell("B2")).toHaveText("2");
  await expect(cell("D5")).toContainText("3.300");
  await clipboard("B2", "3\t1000\r\n5\t160\r\n");
  await expect(cell("D5")).toContainText("4.100");
  expect(await clipboard("B2")).toMatch(/^3\t1\.000,00\s€\r\n5\t160,00\s€/);
  await button(page, "Rückgängig").click();
  await expect(cell("B2")).toHaveText("2");
  await expect(cell("D5")).toContainText("3.300");
  await button(page, "Wiederholen").click();
  await expect(cell("D5")).toContainText("4.100");
  await clipboard("A3", "=1+1");
  await expect(cell("A3")).toHaveText("=1+1");
  await expect(finalHead(page)).toContainText("Entwurf gesichert");
  expect(await revisions(page, file)).toEqual([1]);
  await button(page, "Speichern").click();
  await button(page, "Version speichern").click();
  await expect(finalHead(page)).toContainText("v2");
  const result = await page.request.get(
    "./api/files/" + file.id + "/view?rev=2",
    { headers },
  );
  const sheets = (await result.json()).view.sheets;
  expect(sheets[0].cells.A3).toMatchObject({ raw: "=1+1", type: "s" });
  expect(sheets[0].cells.D3).toMatchObject({ raw: "=B3*C3", value: 800 });
  expect(sheets[1].cells.B1.value).toBe(4100);
  expect(await control(page)).toEqual(["xlsx", "first", "second", "done"]);
});

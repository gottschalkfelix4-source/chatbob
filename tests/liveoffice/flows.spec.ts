import { expect, test, type Page } from "@playwright/test";
import { login } from "../ui/support";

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

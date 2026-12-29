import { test, expect, type Page, webkit } from "@playwright/test";
import { audit, button, isolate } from "../accessibility/support";
import { login } from "../ui/support";

const headers = { "X-Chatbob": "1" };
async function post(p: Page, endpoint: string, data: object) {
  const r = await p.request.post("./api/" + endpoint, { headers, data });
  expect(r.ok(), endpoint + " " + r.status()).toBe(true);
  return r.json();
}

async function share(a: Page, id: string, target: string, actions: string[]) {
  const path = "items/" + id + "/share";
  const body = { target, audience: "user", actions };
  const impact = actions.length
    ? (await post(a, path + "/review", body)).version
    : undefined;
  await post(a, path, { ...body, impact });
}
async function file(a: Page, name: string, content: string) {
  const response = await a.request.post("./api/files", {
    headers,
    multipart: {
      file: { name, mimeType: "text/plain", buffer: Buffer.from(content) },
    },
  });
  expect(response.ok(), name + " " + response.status()).toBe(true);
  return (await response.json()).id as string;
}
async function open(p: Page, touch = false) {
  if (touch) {
    await button(p, "Navigation öffnen").first().tap();
    await button(p, "Suchen").first().tap();
  } else await p.keyboard.press("Control+k");
  const modal = p.getByRole("dialog", { name: "Arbeitsbereich durchsuchen" });
  const box = modal.getByRole("searchbox");
  await expect(box).toBeFocused();
  return {
    modal,
    box,
    rows: modal.locator(".searchResult"),
    detail: modal.locator(".searchExcerpt"),
    peek: modal.locator(".searchPeek"),
    filter: modal.locator(".searchToggle"),
    pages: modal.locator(".searchPages"),
  };
}

test("T05 · Tastatur führt über die geprüfte Vorschau in beide Zweige", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  const requests: string[] = [];
  p.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.includes("/api/search")) {
      expect(u.search).toBe("");
      expect(r.method()).toBe("POST");
    } else if (
      /\/api\/(send|plan|web|research|knowledge\/query|voice\/|tasks\/run)/.test(
        u.pathname,
      )
    )
      requests.push(u.pathname);
  });
  const { modal, box, rows, detail, peek } = await open(p);
  await box.fill("Seestern");
  await expect(rows).toHaveCount(1);
  await box.press("Shift+Enter");
  await expect(detail.locator("mark")).toHaveText("Seestern");
  await expect(detail).toContainText("Westflügel");
  await expect(box).toBeFocused();
  await box.press("ArrowDown");
  await rows.press("ArrowLeft");
  await expect(detail).toHaveCount(0);
  await rows.press("ArrowRight");
  await expect(peek).toHaveAttribute("aria-expanded", "true");
  await audit(p, "Suchvorschau Tastatur");
  await detail.getByRole("button", { name: "Zur Fundstelle" }).click();
  await expect(modal).toHaveCount(0);
  const old = p.locator(".msg.reply").filter({ hasText: "Seestern" });
  await expect(old).toBeFocused();
  await expect(p.locator(".msg.reply").last()).toContainText("Tageslicht");
  await expect(
    p.locator(".msg.reply").filter({ hasText: "Koralle" }),
  ).toHaveCount(0);
  await open(p);
  await box.fill("Koralle");
  await expect(rows).toContainText("Nordflügel");
  await box.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(p.locator(".msg.reply")).toHaveCount(1);
  await expect(p.locator(".msg.reply")).toBeFocused();
  await expect(old).toHaveCount(0);
  await expect(p.locator(".msg.reply")).toContainText("Koralle");
  expect(requests).toEqual([]);
  expect(
    await (await p.request.get("./api/test-search-checks", { headers })).json(),
  ).toEqual({ outbound: 0 });
});

test("Große Filterliste, exakter Begriff, Archiv, Seiten und leere Fehleransicht", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  const { modal, box, rows, filter, pages } = await open(p);
  await box.fill("Saphirhimmel");
  await expect(modal.getByText("Keine Treffer")).toBeVisible();
  await box.fill("„Malt“");
  await expect(modal.getByText("Keine Treffer")).toBeVisible();
  await box.fill("„Malta“");
  await expect(rows).toHaveCount(1);
  await filter.click();
  const project = modal.getByRole("combobox", { name: "Projekt", exact: true });
  await expect(project.locator("option")).toHaveCount(333);
  for (const name of ["Tagung 329", "Tagung 000"])
    await expect(project.getByRole("option", { name })).toHaveCount(1);
  const archive = modal.getByRole("combobox", { name: "Archiv", exact: true });
  await archive.selectOption("all");
  await expect(rows).toHaveCount(2);
  await archive.selectOption("only");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Programm der Konferenz");
  await modal
    .getByRole("combobox", { name: "Durchsuchen", exact: true })
    .selectOption("name");
  await expect(rows).toContainText("Archiv Malta");
  await expect(rows).not.toContainText("Programm der Konferenz");
  await button(p, "Filter zurücksetzen").click();
  await filter.click();
  await box.fill("Baumstreifen");
  await expect(rows).toHaveCount(25);
  await box.press("ArrowDown");
  await rows.first().press("End");
  await expect(rows.last()).toBeFocused();
  await rows.last().press("PageDown");
  await expect(pages).toContainText("Seite 2");
  await expect(box).toBeFocused();
  await box.press("ArrowUp");
  await rows.last().press("PageDown");
  await expect(pages).toContainText("Seite 3");
  await expect(rows).toHaveCount(23);
  await box.press("ArrowDown");
  await rows.first().press("PageUp");
  await expect(pages).toContainText("Seite 2");
  await p.route("**/api/search", (route) =>
    route.fulfill({ status: 403, json: { detail: "Kein Zugriff" } }),
  );
  await button(p, "Treffer aktualisieren").click();
  await expect(modal.getByText(/Kein Zugriff/)).toBeVisible();
  await expect(pages).toHaveCount(0);
  await expect(rows).toHaveCount(0);
});

test("T05 · Entzug vor Sprung, bei offener Vorschau und nach Offline", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const b = await browser.newPage({
    baseURL,
    permissions: [],
    locale: "de-DE",
  });
  try {
    await isolate(a);
    await isolate(b);
    await login(a);
    await login(b, "Lena");
    const uid = (await (await b.request.get("./api/boot", { headers })).json())
      .user.id;
    const id = await file(
      a,
      "Vereinsblatt.txt",
      "Wetterstation ".repeat(24) +
        "Oberdeck " +
        "Windrichtung ".repeat(26) +
        "Meldung Freitag",
    );
    const { modal, box, rows, detail, peek, filter } = await open(b);
    await box.fill("Oberdeck");
    await expect(modal.getByText("Keine Treffer")).toBeVisible();
    await share(a, id, uid, ["use"]);
    await filter.click();
    await modal
      .getByRole("combobox", { name: "Freigabe", exact: true })
      .selectOption("incoming");
    await filter.click();
    await expect(rows).toContainText("Vereinsblatt");
    await expect(rows).not.toContainText("Meldung Freitag");
    await peek.click();
    await expect(detail).toContainText("Meldung Freitag");
    await share(a, id, uid, ["view"]);
    await detail.getByRole("button", { name: "Zur Fundstelle" }).click();
    await expect(modal.getByText(/nicht mehr aktuell/)).toBeVisible();
    await expect(detail).toHaveCount(0);
    await expect(rows).toHaveCount(0);
    await expect(b.locator(".docHead")).toHaveCount(0);
    await share(a, id, uid, ["use"]);
    await button(b, "Treffer aktualisieren").click();
    await peek.click();
    await expect(detail).toContainText("Meldung Freitag");
    await share(a, id, uid, []);
    await expect(modal.getByText("Keine Treffer")).toBeVisible({
      timeout: 8500,
    });
    await expect(modal).not.toContainText("Vereinsblatt");
    await expect(detail).toHaveCount(0);
    await share(a, id, uid, ["use"]);
    await button(b, "Treffer aktualisieren").click();
    await peek.click();
    await expect(detail).toContainText("Meldung Freitag");
    await b.context().setOffline(true);
    await expect(modal.getByText(/Offline/)).toBeVisible();
    await expect(detail).toHaveCount(0);
    await expect(rows).toHaveCount(0);
    await share(a, id, uid, []);
    await b.context().setOffline(false);
    await expect(modal.getByText("Keine Treffer")).toBeVisible();
    await expect(modal).not.toContainText("Vereinsblatt");
  } finally {
    await b.close();
  }
});

test("Neue Dateiversion sperrt den alten Sprung, öffnet nach Neusuche exakt die Fundstelle", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  const id = await file(
    p,
    "Leitstelle.txt",
    "Erster Absatz\nLagerstand Donnerstag",
  );
  const { box, rows, modal } = await open(p);
  await box.fill("Lagerstand");
  await expect(rows).toContainText("v1");
  await expect(rows).toContainText("L2");
  await post(p, "files/" + id + "/commit", {
    base: 1,
    changes: [{ target: "L2", value: "Lagerstand Dienstag" }],
    ack: true,
  });
  await rows.click();
  await expect(modal.getByText(/nicht mehr aktuell/)).toBeVisible();
  await expect(rows).toContainText("Dienstag");
  await expect(rows).toContainText("v2");
  await rows.click();
  await expect(modal).toHaveCount(0);
  await expect(p.locator(".docHead:visible")).toContainText("v2");
  await expect(p.locator(".docHead:visible")).toContainText("Quelle");
});

test("Freigabe einer Projektliste entfällt auf Seite zwei inklusive Dialogfiltern", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const b = await browser.newPage({
    baseURL,
    locale: "de-DE",
    permissions: [],
  });
  try {
    await isolate(a);
    await isolate(b);
    await login(a);
    await login(b, "Lena");
    const uid = (await (await b.request.get("./api/boot", { headers })).json())
      .user.id;
    const { items } = await post(a, "search", {
      q: "Tagung 000",
      kind: "project",
    });
    expect(items).toHaveLength(1);
    const id = items[0].id;
    await share(a, id, uid, ["view"]);
    const { box, rows, filter, modal, pages } = await open(b);
    await box.fill("Baumstreifen");
    await filter.click();
    const project = modal.getByRole("combobox", {
      name: "Projekt",
      exact: true,
    });
    await project.selectOption({ label: "Tagung 000" });
    await expect(rows).toHaveCount(25);
    await button(b, "Weitere Treffer").click();
    await expect(pages).toContainText("Seite 2");
    await share(a, id, uid, []);
    await button(b, "Treffer aktualisieren").click();
    await expect(modal.getByText("Keine Treffer")).toBeVisible();
    await expect(rows).toHaveCount(0);
    await expect(pages).toHaveCount(0);
    await expect(project.locator("option:checked")).toHaveText(
      "Nicht verfügbar",
    );
    await expect(modal).not.toContainText("Tagung 000");
  } finally {
    await b.close();
  }
});

test("T18 · Beitrag in einem isolierten Gruppenchat bis zum Rechteentzug", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const b = await browser.newPage({
    baseURL,
    locale: "de-DE",
    permissions: [],
  });
  try {
    await isolate(a);
    await isolate(b);
    await login(a);
    await login(b, "Max");
    const uid = (await (await b.request.get("./api/boot", { headers })).json())
      .user.id;
    const root = (await post(a, "search", { q: "Tagung 001", kind: "project" }))
      .items[0].id;
    const room = await post(a, "projects/" + root + "/team", {
      name: "Abstimmung",
      request: "create-test-room",
    });
    const msg = await post(a, "team/" + room.id + "/messages", {
      base: 0,
      text: "Treffen im Küstensaal",
      request: "location-test",
    });
    await post(a, "team/" + room.id + "/messages", {
      base: 1,
      text: "Ankunft um neun Uhr",
      request: "arrival-test",
    });
    const { box, rows, modal, peek, detail } = await open(b);
    await box.fill("Küstensaal");
    await expect(modal.getByText("Keine Treffer")).toBeVisible();
    await share(a, root, uid, ["view"]);
    await button(b, "Treffer aktualisieren").click();
    await expect(rows).toContainText("Gruppenchat");
    await peek.click();
    await expect(detail).toContainText("Treffen im Küstensaal");
    await detail.getByRole("button", { name: "Zur Fundstelle" }).click();
    await expect(modal).toHaveCount(0);
    const target = b.locator("#team-" + msg.message);
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    await expect(b.locator(".teamPost").last()).toContainText(
      "Ankunft um neun",
    );
    await share(a, root, uid, []);
    await expect(target).toHaveCount(0, { timeout: 8500 });
    await open(b);
    await box.fill("Küstensaal");
    await expect(modal.getByText("Keine Treffer")).toBeVisible();
  } finally {
    await b.close();
  }
});

test("Langer Verlauf · Ziel im früheren Zweig fokussieren und beide Richtungen wechseln", async ({
  page: p,
}) => {
  await isolate(p);
  await login(p);
  const { box, rows, modal } = await open(p);
  await box.fill("Markierung Sudeten");
  await expect(rows).toHaveCount(1);
  const started = Date.now();
  await rows.click();
  await expect(modal).toHaveCount(0);
  const target = p
    .locator(".msg.question")
    .filter({ hasText: "Markierung Sudeten" });
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(p.locator(".msg.reply").last()).toContainText("Signal 255");
  console.log(
    "512 messages, click to visible focused hit (ms)",
    Date.now() - started,
  );
  await button(p, "Nächster Zweig").click();
  await expect(p.locator(".msg.reply")).toHaveCount(1);
  await expect(p.locator(".msg.reply")).toContainText("Alternative Messreihe");
  const again = Date.now();
  await button(p, "Vorheriger Zweig").click();
  await expect(p.locator(".msg.reply")).toHaveCount(256);
  await expect(p.locator(".msg.reply").last()).toContainText("Signal 255");
  console.log(
    "512 messages, previous branch to final row (ms)",
    Date.now() - again,
  );
  const menu = p.getByRole("menu");
  for (const [index, key] of [
    "ArrowDown",
    "Enter",
    "Space",
    "click",
  ].entries()) {
    const trigger = p
      .locator(".msg.reply")
      .nth(index)
      .getByRole("button", { name: "Mehr", exact: true });
    if (key === "click") await trigger.click();
    else await trigger.press(key);
    await expect(
      menu.getByRole("menuitem", { name: "Verwendeter Kontext" }),
    ).toBeVisible();
    if (key !== "click") {
      await p.keyboard.press("Home");
      await expect(menu.getByRole("menuitem").first()).toBeFocused();
    }
    await p.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
  const last = p.locator(".msg.reply").last();
  const chosen = await last.locator(".prose p").evaluate((el) => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(el);
    const text = selection.toString();
    selection.removeAllRanges();
    // Keep this synthetic copy inside the tab.
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copied = value;
        },
      },
    });
    return text;
  });
  expect(chosen).toBe("Signal 255");
  await last.getByRole("button", { name: "Kopieren", exact: true }).click();
  await expect(p.locator("body")).toHaveAttribute("data-copied", chosen);
});

test("WebKit mobil · Touch, Excel-Endung, Quellenzelle und Vorschau", async ({
  baseURL,
}) => {
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 375, height: 720 },
      hasTouch: true,
      isMobile: true,
      locale: "de-DE",
      permissions: [],
    });
    const p = await context.newPage();
    await isolate(p);
    await login(p);
    const { modal, box, rows, detail, peek, filter } = await open(p, true);
    await modal.getByRole("button", { name: "Dateien", exact: true }).tap();
    await box.fill("Speicher");
    await filter.tap();
    await modal.getByLabel("Dateiendung").fill(".XLSX");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("Kosten.xlsx");
    await expect(rows.first()).toContainText("Planung!A3");
    await expect(rows.last()).toContainText("Diagramm");
    await expect(modal).toBeVisible();
    await expect
      .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await filter.tap();
    await peek.first().tap();
    await expect(detail).toContainText("Speicher");
    await expect
      .poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await audit(p, "Mobile Suchvorschau");
    await detail.getByRole("button", { name: "Zur Fundstelle" }).tap();
    await expect(p.locator(".docHead:visible")).toContainText("Quelle");
    await expect(p.locator('[data-cell="A3"]:visible')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await open(p);
    await box.fill("Speicher");
    await rows.filter({ hasText: "Planung!Diagramm" }).tap();
    await expect(modal).toHaveCount(0);
    await expect(
      p.locator(".workChart.selected .chartHeading:visible"),
    ).toHaveAttribute("aria-pressed", "true");
    await open(p);
    await box.fill("Markierung Sudeten");
    await rows.tap();
    await expect(modal).toHaveCount(0);
    const menu = p
      .locator(".msg.reply")
      .nth(120)
      .getByRole("button", { name: "Mehr", exact: true });
    await menu.tap();
    await expect(
      p.getByRole("menuitem", { name: "Verwendeter Kontext" }),
    ).toBeVisible();
    await p.keyboard.press("Escape");
    await expect(menu).toBeFocused();
  } finally {
    await browser.close();
  }
});

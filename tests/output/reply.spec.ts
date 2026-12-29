import {
  test,
  expect,
  type Page,
  type Locator,
  webkit,
} from "@playwright/test";
import { audit, button, composer, isolate } from "../accessibility/support";
import { login } from "../ui/support";
import { readFileSync } from "node:fs";

const headers = { "X-Chatbob": "1" };
async function gate(p: Page, action = "state") {
  const r = await p.request.post("./api/test-output/" + action, { headers });
  expect(r.ok()).toBe(true);
  return r.json();
}
async function start(p: Page) {
  await isolate(p);
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          document.body.dataset.copied = value;
        },
      },
    }),
  );
  await login(p);
  await gate(p, "reset");
}
async function ask(p: Page, text: string) {
  const sent = p.waitForResponse("**/api/send", { timeout: 9000 });
  await composer(p).fill(text);
  await composer(p).press("Enter");
  const response = await sent;
  expect(response.ok()).toBeTruthy();
  return response.json();
}
async function probe(p: Page) {
  await p.evaluate(() => {
    const frames: {
      ms: number;
      phase: string;
      top: number;
      left: number;
      opacity: number;
      copies: number;
      waiting: boolean;
      letters: number;
      raw: boolean;
      clock: number;
      mode: string;
      height: number;
    }[] = [];
    const start = performance.now();
    let request = 0;
    function sample() {
      const items = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".answerProgress .answerActivity",
        ),
      ).filter((el) => el.offsetWidth > 0);
      const el = items[0],
        r = el?.getBoundingClientRect();
      let opacity = 1;
      for (let n: HTMLElement | null = el; n; n = n.parentElement)
        opacity *= Number(getComputedStyle(n).opacity);
      const article = document.querySelector<HTMLElement>(".reply:last-child");
      const answer = article?.querySelector<HTMLElement>(".prose");
      const mode = article?.querySelector(".generatedSummary")
        ? "office"
        : article?.querySelector(".issue,.outputNotice")
          ? "error"
          : article?.querySelector(".sources")
            ? "source"
            : "";
      frames.push({
        ms: Math.round(performance.now() - start),
        phase: el?.dataset.phase || "",
        top: Math.round(r?.y || 0),
        left: Math.round(r?.x || 0),
        opacity: Number(opacity.toFixed(2)),
        copies: items.length,
        waiting: !!document.querySelector(".messages > .busy"),
        letters: answer?.offsetHeight ? answer?.textContent?.length || 0 : 0,
        raw:
          !!answer?.offsetHeight &&
          /^#|~~~|\*\*/.test(answer?.textContent || ""),
        clock: Math.round(
          Number(
            el?.querySelector(".answerActivityLabel")?.getAnimations()[0]
              ?.startTime ?? -1,
          ),
        ),
        mode,
        height: Math.round(
          document.querySelector(".answerProgressRow")?.getBoundingClientRect()
            ?.height || 0,
        ),
      });
      request = requestAnimationFrame(sample);
    }
    request = requestAnimationFrame(sample);
    Object.assign(window, {
      endProbe: () => {
        cancelAnimationFrame(request);
        return frames;
      },
    });
  });
}
type Frame = {
  ms: number;
  phase: string;
  top: number;
  left: number;
  opacity: number;
  copies: number;
  waiting: boolean;
  letters: number;
  raw: boolean;
  clock: number;
  mode: string;
  height: number;
};
async function observed(p: Page) {
  const frames = await p.evaluate(() =>
    (window as unknown as { endProbe: () => Frame[] }).endProbe(),
  );
  const changes = frames.filter(
    (f, i) =>
      !i ||
      f.phase !== frames[i - 1].phase ||
      f.waiting !== frames[i - 1].waiting ||
      !!f.letters !== !!frames[i - 1].letters ||
      f.mode !== frames[i - 1].mode ||
      f.copies !== frames[i - 1].copies ||
      (f.left !== frames[i - 1].left && !f.letters),
  );
  console.log("Transitions", JSON.stringify(changes.slice(0, 4)), {
    raw: frames.filter((f) => f.raw).length,
    clock: [...new Set(frames.filter((f) => f.clock >= 0).map((f) => f.clock))],
    shifts: [...new Set(frames.filter((f) => f.phase).map((f) => f.left))],
  });
  return frames;
}

test("T07 Messung · Vorprüfung, bestätigter Auftrag, Schreiben, Ende", async ({
  page: p,
}) => {
  await start(p);
  await p.route("**/api/plan", async (r) => {
    await new Promise((r) => setTimeout(r, 190));
    await r.continue();
  });
  await p.route("**/api/chats/*", async (r) => {
    await new Promise((r) => setTimeout(r, 260));
    await r.continue();
  });
  await probe(p);
  const result = await ask(p, "Wochenplan für das Team");
  expect(result.answers).toHaveLength(1);
  await expect(
    p.locator('.reply .answerActivity[data-phase="thinking"]'),
  ).toBeVisible();
  await p.waitForTimeout(330);
  await gate(p, "think");
  await expect(p.locator(".reply .prose")).toContainText("Montag");
  await gate(p, "part1");
  await expect(p.locator(".reply .prose")).toContainText("Dienstag");
  await gate(p, "part2");
  await expect(p.locator(".reply .prose")).toContainText("Mittwoch");
  await expect(p.locator(".answerActivity")).toHaveCount(0);
  await p.waitForTimeout(120);
  const frames = await observed(p);
  const live = continuous(frames);
  expect(
    new Set(live.filter((f) => f.clock >= 0).map((f) => f.clock)).size,
  ).toBe(1);
  expect([...new Set(live.map((f) => f.phase))]).toEqual([
    "thinking",
    "writing",
  ]);
  const ink = frames.find((f) => f.letters > 0);
  expect(ink?.phase).toBe("writing");
  expect(new Set(live.map((f) => f.top)).size).toBe(1);
  expect(new Set(live.map((f) => f.left)).size).toBe(1);
  expect(
    new Set(frames.filter((f) => f.height).map((f) => f.height)).size,
  ).toBe(1);
  expect(frames.at(-1)?.letters).toBeGreaterThan(100);
  expect((await gate(p)).calls).toHaveLength(1);
});

function continuous(frames: Frame[]) {
  const first = frames.findIndex((f) => !!f.phase),
    end = frames.map((f) => !!f.phase).lastIndexOf(true);
  expect(first).toBeGreaterThanOrEqual(0);
  const live = frames.slice(first, end + 1);
  expect(live.length).toBeGreaterThan(1);
  expect(
    live.filter(
      (f) => f.copies !== 1 || f.waiting || f.opacity < 0.95 || !f.height,
    ),
  ).toEqual([]);
  return live;
}
async function photo(p: Page, file: string) {
  if (process.env.CHATBOB_OUTPUT_SHOTS !== "1") return;
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            Number.isFinite(a.effect?.getComputedTiming().endTime),
        )
        .map((a) => a.finished),
    );
  });
  await p.screenshot({ path: "docs/screens/output/" + file + ".png" });
}
async function motion(el: Locator, expected = true) {
  const moving = await el.evaluate(async (e) => {
    const list = e
      .getAnimations({ subtree: true })
      .filter(
        (a) =>
          a.playState === "running" &&
          a.effect?.getComputedTiming().iterations === Infinity,
      );
    const first = list.map((a) => Number(a.currentTime));
    await new Promise((r) => setTimeout(r, 140));
    return list.filter((a, i) => Number(a.currentTime) > first[i]).length;
  });
  if (expected) expect(moving).toBeGreaterThanOrEqual(2);
  else expect(moving).toBe(0);
}
async function end(p: Page) {
  await expect(p.locator(".answerProgress .answerActivity")).toHaveCount(0);
  await p.waitForTimeout(100);
  const state = await gate(p);
  expect(state.peak).toBe(1);
  expect(state.blocked).toBe(0);
}
// A running animation alone is not proof of legible text. Sample real browser
// pixels at both ends of a cycle and in the middle. Detect clipped letters
// independently of text colour, the theme and subpixel font rasterisation.
async function inkBounds(status: Locator) {
  const label = status.locator(".answerActivityLabel");
  const ink = [];
  for (const fraction of [0, 0.45, 0.92]) {
    await label.evaluate((node, fraction) => {
      const a = node.getAnimations()[0];
      a.pause();
      const timing = a.effect!.getTiming();
      a.currentTime = Number(timing.delay) + fraction * Number(timing.duration);
    }, fraction);
    const bytes = await label.screenshot();
    const edges = await label.evaluate(
      async (_, data) => {
        const img = await createImageBitmap(
          new Blob([Uint8Array.from(data)], { type: "image/png" }),
        );
        const { width: w, height: h } = img,
          canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        img.close();
        const pixels = ctx.getImageData(0, 0, w, h).data;
        let left = w,
          right = w;
        for (let i = 0; i < w * h; i++) {
          if (Math.abs(pixels[4 * i] - pixels[0]) < 50) continue;
          left = Math.min(i % w, left);
          right = Math.min(w - 1 - (i % w), right);
        }
        return { w, left, right };
      },
      [...bytes],
    );
    ink.push(edges);
  }
  await label.evaluate((node) => {
    const a = node.getAnimations()[0];
    a.play();
    a.startTime = 0;
  });
  console.log("Glyphenränder", ink);
  expect(
    ink.every(({ left, right, w }) => left < w * 0.09 && right < w * 0.09),
  ).toBe(true);
}
const status = (p: Page, phase: string) =>
  p.locator(
    '.reply .answerProgress .answerActivity[data-phase="' + phase + '"]',
  );

test("T07 Verbindung verloren, gleicher Auftrag nach Neuladen und expliziter Stopp", async ({
  page: p,
}) => {
  await start(p);
  let sends = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/api/send") && r.method() === "POST") sends++;
  });
  const id = (await ask(p, "Wochenplan für unsere Gruppe")).answers[0];
  await gate(p, "think");
  const answer = p.locator("#msg-" + id);
  await expect(answer).toContainText("Montag sammeln wir");
  await p.context().setOffline(true);
  await expect(p.locator(".responseReconnect")).toBeVisible();
  await expect(answer).toContainText("Montag sammeln wir");
  await p.context().setOffline(false);
  await expect(p.locator(".responseReconnect")).toHaveCount(0);
  await gate(p, "part1");
  await expect(answer).toContainText("Dienstag vergleichen wir");
  await p.reload();
  await expect(answer).toContainText("Dienstag vergleichen wir");
  await button(p, "Stoppen").click();
  await expect(answer).toContainText(/Gestoppt|Angehalten/i);
  await gate(p, "part2");
  await p.reload();
  await expect(answer).toContainText("Dienstag vergleichen wir");
  await expect(answer).not.toContainText("Mittwoch");
  expect((await answer.innerText()).match(/Montag/g)).toHaveLength(1);
  await end(p);
  expect(sends).toBe(1);
  expect((await gate(p)).calls).toHaveLength(1);
});
test("T07 Alter Chatabruf nach Wiederanbindung darf neue Antwortteile nicht verdrängen", async ({
  page: p,
}) => {
  await start(p);
  const { chat, answers } = await ask(p, "Wochenplan für unsere Gruppe");
  const answer = p.locator("#msg-" + answers[0]);
  await gate(p, "think");
  await expect(answer).toContainText("Montag sammeln wir die Vorschläge.");

  // Keep the Monday snapshot in flight until the reconnected stream displays Tuesday.
  const second = "Dienstag vergleichen wir die Entwürfe.";
  let previous = "",
    finished = false,
    release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  await p.route(
    "**/api/chats/" + chat,
    async (route) => {
      const response = await route.fetch();
      const snapshot = await response.json();
      previous = snapshot.messages.at(-1).text;
      await hold;
      await route.fulfill({ response });
      finished = true;
    },
    { times: 1 },
  );
  try {
    await p.context().setOffline(true);
    await expect(p.locator(".responseReconnect")).toBeVisible();
    await p.context().setOffline(false);
    await expect.poll(() => previous).toContain("Montag sammeln wir");
    expect(previous).not.toContain("Dienstag");
    await expect(p.locator(".responseReconnect")).toHaveCount(0);
    await gate(p, "part1");
    await expect(answer).toContainText(second);
  } finally {
    release();
  }
  await expect.poll(() => finished).toBe(true);
  await p.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  expect(await answer.innerText()).toContain(second);
  await gate(p, "part2");
  await expect(answer).toContainText("Mittwoch fällt die Entscheidung.");
  await end(p);
  expect((await answer.innerText()).split(second)).toHaveLength(2);
  expect((await gate(p)).calls).toHaveLength(1);
});

for (const empty of [true, false])
  test(
    "T07 Abbruch " + (empty ? "ohne Ausgabe" : "mit Teilantwort"),
    async ({ page: p }) => {
      await start(p);
      await probe(p);
      await ask(p, empty ? "Leerprobe" : "Abbruchprobe");
      const row = p.locator(".reply");
      if (!empty) await expect(row).toContainText("erste Teil bleibt erhalten");
      else await expect(status(p, "thinking")).toBeVisible();
      await gate(p, empty ? "empty" : "error");
      await expect(row.locator(".issue")).toBeVisible();
      await end(p);
      const frames = await observed(p);
      continuous(frames);
      const tail = frames.slice(
        frames.map((f) => !!f.phase).lastIndexOf(true) + 1,
      );
      expect(tail.length).toBeGreaterThan(0);
      expect(tail.every((f) => f.mode === "error")).toBeTruthy();
      await row.locator(".answerHistoryToggle").click();
      await expect(row.locator(".activityOutcome")).toHaveAttribute(
        "data-state",
        empty ? "failed" : "interrupted",
      );
      if (empty) await expect(row.locator(".prose")).toHaveCount(0);
      else await expect(row).toContainText("erste Teil bleibt erhalten");
      expect((await gate(p)).calls).toHaveLength(1);
    },
  );

test("T07 Code und Formel, Animation und sichere Aktionen", async ({
  page: p,
}) => {
  await start(p);
  await probe(p);
  await ask(p, "Zeige die Belegung der Ladepunkte an einem Rechenbeispiel.");
  const code = status(p, "code");
  await expect(code).toBeVisible();
  await expect(p.locator(".reply .code pre")).toContainText(
    "anteil = belegt / gesamt",
  );
  await motion(code);
  await inkBounds(code);
  await photo(p, "desktop/code");
  const history = p.locator(".reply .answerHistoryToggle");
  await history.click();
  await expect(
    p.locator('.answerTimeline li[data-phase="code"]'),
  ).toBeVisible();
  await gate(p, "code");
  await expect(p.locator(".formulaPreview .katex")).toBeVisible();
  await end(p);
  continuous(await observed(p));
  await expect(history).toHaveAttribute("aria-expanded", "true");
  await expect(p.locator(".activityOutcome")).toHaveAttribute(
    "data-state",
    "done",
  );
  await expect(p.locator(".answerTimeline time").first()).toHaveAttribute(
    "datetime",
    /^PT.*S$/,
  );
  await history.click();
  const blocks = p.locator(".prose .code");
  await expect(blocks).toHaveCount(2);
  const py = blocks.first();
  const source = await py.locator("pre").textContent();
  expect(source).toContain('print(f"Auslastung: {anteil:.0%}")');
  await py.getByRole("button", { name: "Code kopieren" }).click();
  expect(await p.locator("body").getAttribute("data-copied")).toBe(source);
  const download = p.waitForEvent("download");
  await py.getByRole("button", { name: "Herunterladen" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("code.py");
  expect(readFileSync(await file.path(), "utf8")).toBe(source);
  await blocks.last().locator("summary").click();
  await expect(blocks.last().locator("pre")).toContainText("\\frac{18}{24}");
  await audit(p, "Code und Formel");
  await py.getByRole("button", { name: "Code öffnen" }).click();
  await expect(
    p.getByRole("textbox", { name: "Code", exact: true }),
  ).toHaveValue(source!);
});
test("T07 Quellen bis zur Office-Vorschau ohne Klartext", async ({
  page: p,
}) => {
  await start(p);
  await probe(p);
  await ask(p, "Suche im Internet nach Stadtpark Neustadt und erstelle Excel");
  for (const phase of ["search", "fetch"]) {
    const current = status(p, phase);
    await expect(current).toBeVisible();
    await motion(current);
    await gate(p, phase);
  }
  await expect.poll(async () => (await gate(p)).events).toContain("analysis");
  await gate(p, "analysis");
  await expect(p.locator(".liveOfficeGrid")).toContainText("Rosengarten");
  await expect(p.locator(".reply .prose")).toHaveCount(0);
  await motion(status(p, "compose"));
  await photo(p, "desktop/draft");
  await gate(p, "office");
  await expect(p.locator(".generatedSummary")).toBeVisible();
  await end(p);
  const frames = await observed(p);
  continuous(frames);
  const x = frames.filter((f) => f.phase).map((f) => f.left);
  expect(new Set(x).size).toBeGreaterThan(3);
  expect(x).toEqual(x.slice().sort((a, b) => b - a));
  expect(frames.some((f) => f.letters > 0)).toBeFalsy();
  expect(frames.at(-1)?.mode).toBe("office");
  await expect(p.locator(".reply .sources button").first()).toBeVisible();
  await expect(p.locator(".reply .answerHistoryToggle")).toHaveText(
    "Datei erstellt",
  );
  await p.locator(".reply .answerHistoryToggle").click();
  await expect(p.locator(".activityFile")).toBeVisible();
  await expect(p.locator(".activitySources")).toBeVisible();
  for (const phase of [
    "search",
    "fetch",
    "compose",
    "build",
    "preview",
    "save",
  ])
    await expect(
      p.locator('.answerTimeline li[data-phase="' + phase + '"]').first(),
    ).toBeVisible();
  await expect(p.locator('.docPane [data-cell="A3"]').first()).toContainText(
    "Rosengarten",
  );
  await photo(p, "desktop/history");
  await p.locator(".activitySources").click();
  await expect(p.getByRole("dialog")).toContainText("Stadtpark");
});

async function fits(p: Page) {
  const overflow = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        "body,main,.messages,.reading,.msg,.prose,.code,.answerProgress,.answerProgressRow,.answerActivity",
      ),
    )
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  );
  expect(overflow).toEqual([]);
}
test("T07 schmale Ansicht, echte Seitenschritte und Belege", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 375, height: 812 });
  await start(p);
  await probe(p);
  await ask(p, "Suche im Internet nach Stadtpark Neustadt.");
  for (const [phase, gateName] of [
    ["search", "search"],
    ["fetch", "fetch"],
    ["analyze", "analysis"],
  ]) {
    const label = status(p, phase);
    await expect(label).toBeVisible();
    await motion(label);
    await fits(p);
    if (phase === "fetch") {
      await expect(label).toContainText("garten.example.org");
      await photo(p, "mobile/research");
    }
    await gate(p, gateName);
  }
  await expect(status(p, "writing")).toBeVisible();
  await expect(p.locator(".reply .prose")).toContainText("15 Bänke");
  await gate(p, "evidence");
  await expect(p.locator(".reply .sources button").first()).toBeVisible();
  await end(p);
  const live = continuous(await observed(p));
  expect(new Set(live.map((f) => f.top)).size).toBe(1);
  expect(new Set(live.map((f) => f.left)).size).toBe(1);
  expect(new Set(live.map((f) => f.height)).size).toBe(1);
  await expect(p.locator(".reply .answerHistoryToggle")).toHaveText(
    "Im Web gesucht",
  );
  await p.locator(".answerHistoryToggle").click();
  await expect(p.locator(".activitySources")).toBeVisible();
  await fits(p);
  await photo(p, "mobile/evidence");
  await audit(p, "375 px mit Beleg und Verlauf");
});
test("T07 WebKit, Berührung und ruhende Animationen", async () => {
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({
      baseURL: "http://127.0.0.1:18461",
      locale: "de-DE",
      permissions: [],
      reducedMotion: "reduce",
      viewport: { width: 375, height: 812 },
      hasTouch: true,
      isMobile: true,
    });
    const p = await context.newPage();
    await start(p);
    await probe(p);
    await ask(
      p,
      "Erkläre die Belegung der Ladepunkte an einem Rechenbeispiel.",
    );
    await expect(status(p, "code")).toBeVisible();
    await expect(p.locator(".prose .code pre")).toContainText(
      "anteil = belegt / gesamt",
    );
    await motion(status(p, "code"), false);
    await fits(p);
    await gate(p, "code");
    await expect(p.locator(".formulaPreview .katex")).toBeVisible();
    await end(p);
    continuous(await observed(p));
    await fits(p);
    await photo(p, "mobile/formula");
    const details = p.locator(".formulaSource summary");
    await details.tap();
    await expect(p.locator(".formulaSource pre")).toContainText(
      "\\frac{18}{24}",
    );
    await details.tap();
    await p.locator(".answerHistoryToggle").tap();
    await expect(p.locator(".activityOutcome")).toBeVisible();
    await fits(p);
    await context.close();
  } finally {
    await browser.close();
  }
});
test("Markdown, Codeumbruch, KaTeX, ungültige Zeichen und nicht vertrauenswürdige Ziele", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 320, height: 740 });
  await start(p);
  await ask(p, "Formelprobe");
  const prose = p.locator(".reply .prose");
  await expect(prose).toContainText("Markup");
  await expect(prose.locator(".formulaPreview .katex")).toHaveCount(2);
  await expect(prose.locator(".katex-display")).toHaveCount(3);
  await expect(prose.locator(".katex")).toHaveCount(5);
  await expect(prose.locator(".code")).toHaveCount(6);
  await expect(prose.locator(".code").first().locator(".spread")).toContainText(
    "math",
  );
  await expect(prose.locator(".code pre").nth(1)).toContainText(
    "notARealCommand",
  );
  await expect(prose.locator(".code pre").nth(3)).toContainText(
    "=SUMME(B2:B6)",
  );
  await expect(prose.locator(".code pre").last()).toContainText("\\href");
  await expect(prose.locator("a")).toHaveCount(1);
  await expect(prose.locator("a")).toHaveAttribute(
    "href",
    "https://beispiel.test/info",
  );
  await expect(prose.locator("img,iframe,script,object")).toHaveCount(0);
  const py = prose.locator(".code").nth(4);
  const pre = py.locator("pre");
  const before = await pre.textContent();
  expect(await pre.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  await py.getByRole("button", { name: "Codezeilen umbrechen" }).click();
  await expect(py).toHaveAttribute("data-wrap", "true");
  expect(await pre.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
    true,
  );
  expect(await pre.textContent()).toBe(before);
  await fits(p);
  await end(p);
});
test("Langer Stream mit 45 Abschnitten respektiert Leserposition und Abschnittswechsel", async ({
  page: p,
}) => {
  await start(p);
  await probe(p);
  await ask(p, "Ausführliches Logbuch");
  const first = p.getByRole("heading", { name: "Abschnitt 1", exact: true });
  const messages = p.locator(".messages");
  await expect(
    p.getByRole("heading", { name: "Abschnitt 12", exact: true }),
  ).toBeVisible();
  await messages.evaluate((e) => (e.scrollTop = 0));
  await expect(button(p, "Zur neuesten Antwort")).toBeVisible();
  await expect(first).toBeInViewport();
  const at = await first.boundingBox();
  await expect(
    p.getByRole("heading", { name: "Abschnitt 45", exact: true }),
  ).toBeVisible();
  await expect(first).toBeInViewport();
  expect(Math.abs((await first.boundingBox())!.y - at!.y)).toBeLessThan(3);
  await gate(p, "tail");
  await expect(p.locator(".reply .prose")).toContainText(
    "Alle Abschnitte vollständig.",
  );
  await end(p);
  const frames = await observed(p);
  const live = continuous(frames).filter((f) => f.letters > 0);
  expect([...new Set(live.map((f) => f.phase))]).toEqual(["writing"]);
  const changes = live.filter(
    (f, i) => i === 0 || f.letters !== live[i - 1].letters,
  );
  const gaps = changes
    .slice(1)
    .map((f, i) => f.ms - changes[i].ms)
    .sort((a, b) => a - b);
  const p95 = gaps[Math.floor(gaps.length * 0.95)];
  console.log("Langer Stream", {
    samples: live.length,
    updates: changes.length,
    p95,
    max: gaps.at(-1),
    length: frames.at(-1)?.letters,
  });
  expect(changes.length).toBeGreaterThan(45);
  expect(p95).toBeLessThan(250);
  await expect(first).toBeInViewport();
  await button(p, "Abschnitte").click();
  await expect(p.getByRole("menuitem")).toHaveCount(47);
  await p.getByRole("menuitem", { name: /Abschnitt 27/ }).click();
  await expect(
    p.getByRole("heading", { name: "Abschnitt 27", exact: true }),
  ).toBeFocused();
  await button(p, "Zur neuesten Antwort").click();
  await expect(
    p.getByText("Alle Abschnitte vollständig.", { exact: true }),
  ).toBeInViewport();
  await fits(p);
});
test("T08 frühere Frage, erneute Ausgabe, aktiver Modellzweig und externe Freigabe", async ({
  page: p,
}) => {
  await start(p);
  await ask(p, "Nenne erstes Ziel");
  const question = p.locator(".msg.question").first();
  const reply = p.locator(".msg.reply").first();
  const turn = async (text: string) => {
    await expect(reply.locator(".prose")).toContainText(text);
    await expect(reply.locator(".answerActivity")).toHaveCount(0);
  };
  await turn("Ausgangspunkt Erfurt.");
  await question.getByRole("button", { name: "Frage bearbeiten" }).click();
  await expect(composer(p)).toHaveValue("Nenne erstes Ziel");
  await ask(p, "Nenne zweites Ziel");
  await turn("Ausgangspunkt Leipzig.");
  await probe(p);
  await question.getByRole("button", { name: "Vorheriger Zweig" }).click();
  await turn("Ausgangspunkt Erfurt.");
  await question.getByRole("button", { name: "Nächster Zweig" }).click();
  await turn("Ausgangspunkt Leipzig.");
  const revisit = await observed(p);
  expect(revisit.filter((f) => f.phase)).toHaveLength(0);
  await reply.getByRole("button", { name: "Mehr", exact: true }).click();
  await p.getByRole("menuitem", { name: /Kompakt/ }).click();
  await turn("Ausgangspunkt Dresden.");
  await reply.getByRole("button", { name: "Vorheriger Zweig" }).click();
  await turn("Ausgangspunkt Leipzig.");
  await reply.getByRole("button", { name: "Nächster Zweig" }).click();
  await turn("Ausgangspunkt Dresden.");
  await ask(p, "Welcher Ort steht in deiner vorigen Antwort?");
  const next = p.locator(".msg.reply").last();
  await expect(next).toContainText("Dresden gehört zum aktuellen Zweig.");
  await end(p);
  const before = await gate(p);
  expect(before.calls).toHaveLength(4);
  expect(before.calls.at(-1).history).toEqual(["Ausgangspunkt Dresden."]);
  await next.getByRole("button", { name: "Mehr", exact: true }).click();
  await p.getByRole("menuitem", { name: /Redaktion/ }).click();
  await expect(p.locator(".transfer")).toBeVisible();
  await expect(p.locator(".transfer")).toContainText("Verlauf mitsenden?");
  await p
    .locator(".transfer")
    .getByRole("button", { name: "Abbrechen" })
    .click();
  expect((await gate(p)).calls).toEqual(before.calls);
  await p.reload();
  await expect(next).toContainText("Dresden gehört zum aktuellen Zweig.");
  await expect(p.locator(".reply")).toHaveCount(2);
});
test("Kaltstart verlangsamt geladener Markdown-Komponente", async ({
  page: p,
}) => {
  let hold = false;
  await p.route("**/assets/Rich-*.js", async (route) => {
    hold = true;
    await new Promise((resolve) => setTimeout(resolve, 940));
    await route.continue();
  });
  await start(p);
  await probe(p);
  await ask(p, "Wochenplan als Überschrift");
  await gate(p, "think");
  await expect(
    p.getByRole("heading", { name: "Wochenplan", exact: true }),
  ).toBeVisible();
  await gate(p, "part1");
  await gate(p, "part2");
  await expect(p.locator(".reply .prose")).toContainText("Entscheidung.");
  await end(p);
  const frames = await observed(p);
  continuous(frames);
  expect(hold).toBe(true);
  expect(frames.filter((f) => f.raw)).toEqual([]);
});
test("Kurzbeispiele im Wechsel zwischen Code und Fließtext", async ({
  page: p,
}) => {
  await start(p);
  await probe(p);
  await ask(p, "Zeige Kurzbeispiele in Python.");
  await expect(p.locator(".reply .prose")).toContainText("for i in range(1,6)");
  await expect(status(p, "code")).toBeVisible();
  await gate(p, "longCode");
  await expect(p.locator(".reply .prose")).toContainText(
    "Eine Schleife erledigt das Gleiche.",
  );
  await expect(status(p, "writing")).toBeVisible();
  await gate(p, "explain");
  await end(p);
  const live = continuous(await observed(p));
  const phases = live
    .filter((f, i) => i === 0 || f.phase !== live[i - 1].phase)
    .map((f) => f.phase);
  await p.locator(".answerHistoryToggle").click();
  const steps = await p
    .locator(".answerTimeline li")
    .evaluateAll((els) => els.map((e) => e.dataset.phase));
  console.log("Wechsel", phases, steps);
  expect(phases.filter((phase) => phase !== "thinking")).toEqual([
    "writing",
    "code",
    "writing",
  ]);
  expect(steps.filter((phase) => phase === "code")).toHaveLength(6);
  await expect(p.locator(".prose .code")).toHaveCount(6);
});
test("Dunkelmodus, lesbare Schrift und Bewegungswechsel im laufenden Chat", async ({
  page: p,
}) => {
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await start(p);
  await expect(p.locator("html")).toHaveAttribute("data-theme", "dark");
  await ask(p, "Wochenplan für das Treffen");
  const think = status(p, "thinking");
  await expect(think).toBeVisible();
  await motion(think);
  await inkBounds(think);
  // Hold a real server phase open. No timing fields are patched in the UI.
  await p.waitForTimeout(1150);
  await photo(p, "desktop/thinking");
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await motion(think, false);
  await gate(p, "think");
  await expect(p.locator(".reply .prose")).toContainText("Montag sammeln wir");
  await motion(status(p, "writing"), false);
  await gate(p, "part1");
  await gate(p, "part2");
  await expect(p.locator(".reply .prose")).toContainText("Entscheidung.");
  await end(p);
  const summary = p.locator(".reply .answerHistoryToggle");
  await expect(summary).toHaveText(/^[1-9]\d*s nachgedacht$/);
  await expect(summary).toHaveAccessibleName(/nachgedacht, Aktivität/);
  await expect(summary.locator("svg")).toHaveCount(1);
  await photo(p, "desktop/answer");
  await summary.focus();
  await p.keyboard.press("Enter");
  const detail = p.locator(".reply .activityDetails");
  await expect(detail).toBeVisible();
  await expect(detail.locator(".activitySummary")).toContainText("Gesamt");
  const stamp = await detail
    .locator('li[data-phase="thinking"] time')
    .getAttribute("datetime");
  expect(await summary.textContent()).toBe(
    Math.round(Number(stamp?.slice(2, -1))) + "s nachgedacht",
  );
  await p.keyboard.press("Space");
  await expect(detail).not.toBeVisible();
  await expect(summary).toBeFocused();
});
test("Recherche ohne Antwort zeigt ausschließlich Fehler und verfügbare Belege", async ({
  page: p,
}) => {
  await start(p);
  await probe(p);
  await ask(p, "Suche im Internet nach Stadtpark Neustadt. Leerprobe");
  for (const phase of ["search", "fetch"]) {
    await expect(status(p, phase)).toBeVisible();
    await gate(p, phase);
  }
  await expect(status(p, "analyze")).toBeVisible();
  await gate(p, "empty");
  await expect(p.locator(".reply .issue")).toBeVisible();
  await expect(p.locator(".reply .prose")).toHaveCount(0);
  await expect(p.locator(".reply .sources button").first()).toBeVisible();
  await end(p);
  const frames = await observed(p);
  continuous(frames);
  expect(frames.filter((f) => f.letters)).toHaveLength(0);
  await p.locator(".answerHistoryToggle").click();
  await expect(p.locator(".activitySources")).toBeVisible();
  await expect(p.locator(".activityOutcome")).toHaveAttribute(
    "data-state",
    "failed",
  );
});

for (const interrupt of [false, true]) {
  test(
    "Gestreamte Fettschrift und Tabelle " +
      (interrupt ? "mit Stopp" : "mit Abschluss"),
    async ({ page: p }) => {
      await start(p);
      const id = (await ask(p, "Paketgrenzen der Übertragung")).answers[0];
      const answer = p.locator("#msg-" + id);
      const prose = answer.locator(".prose");
      await expect(prose.locator("strong")).toHaveText("drei Sp");
      await expect(prose).not.toContainText("*");
      await gate(p, "bold");
      await expect(prose.locator("strong")).toHaveText("drei Spalten");
      await expect(prose).not.toContainText("*");
      if (interrupt) {
        await button(p, "Stoppen").click();
        await expect(answer).toContainText(/Gestoppt|Angehalten/i);
      }
      await gate(p, "closing");
      if (!interrupt) {
        await expect(prose.locator("th")).toHaveText(["Posten", "Meng"]);
        await expect(prose).not.toContainText("|");
      }
      await gate(p, "columns");
      if (!interrupt) {
        await expect(prose.locator("th")).toHaveText([
          "Posten",
          "Menge",
          "Preis",
        ]);
        await expect(prose).not.toContainText("---");
      }
      await gate(p, "separator");
      if (!interrupt) {
        await expect(prose.locator("td")).toHaveText(["Papier", "4", "12 €"]);
        await expect(prose).toContainText("Fertig.");
      }
      await end(p);
      const expected =
        "Hier sind **drei Spalten*" +
        (interrupt
          ? ""
          : "* für den Einkauf.\n\n| Posten | Menge | Preis |\n|---|---|---|\n| Papier | 4 | 12 € |\n\nFertig.");
      for (const reload of [false, true]) {
        if (reload) await p.reload();
        await answer
          .getByRole("button", { name: "Kopieren", exact: true })
          .click();
        await expect(p.locator("body")).toHaveAttribute(
          "data-copied",
          expected,
        );
      }
    },
  );
}

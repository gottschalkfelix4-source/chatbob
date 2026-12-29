import {
  test,
  expect,
  chromium,
  firefox,
  webkit,
  type Page,
} from "@playwright/test";
import { login, shot } from "./support";
import AxeBuilder from "@axe-core/playwright";
import { writeFileSync, mkdirSync } from "node:fs";

async function openNav(p: Page) {
  const b = p.getByRole("button", { name: /^Navigation( öffnen)?$/ });
  if (
    !(await p.locator(".sidebar .profile span.ellipsis").isVisible()) &&
    (await b.isVisible())
  )
    await b.click();
}
async function check(p: Page, label: string) {
  const report = await p.evaluate(() => {
    const el = document.documentElement;
    return {
      width: innerWidth,
      scrollWidth: el.scrollWidth,
      over: el.scrollWidth > innerWidth + 1,
      files: [
        ...document.querySelectorAll<HTMLInputElement>("input[hidden]"),
      ].filter((e) => e.offsetWidth > 0).length,
      edge: [
        ...document.querySelectorAll<HTMLElement>(
          ".composeTools button,.pagebar button,.docHead button,.chatHead button",
        ),
      ]
        .map((e) => [e, e.getBoundingClientRect()] as const)
        .filter(
          ([el, r]) => r.width > 0 && (r.right > innerWidth + 1 || r.left < -1),
        )
        .map(([e, r]) => e.getAttribute("aria-label") || e.innerText),
    };
  });
  expect.soft(report, label).toMatchObject({ over: false, files: 0, edge: [] });
}

for (const width of [1440, 360]) {
  test("screens " + width, async ({ page: p }) => {
    test.setTimeout(90000);
    await p.setViewportSize({ width, height: width === 360 ? 800 : 900 });
    const errors: string[] = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (resp) => {
      if (resp.status() >= 400) console.log(resp.status(), resp.url());
    });
    await login(p);
    await check(p, "initial");
    const small = width === 360;
    if (small) {
      await shot(p, "chat");
      await p.locator(".modelChoose").click();
      await p.getByRole("dialog").waitFor();
      await shot(p, "models");
      await p.keyboard.press("Escape");
    }
    await p.getByRole("button", { name: "Sprachchat", exact: true }).click();
    await p.locator(".voiceBox .issue").waitFor();
    await shot(p, "voice-setup");
    await p
      .locator(".voiceBox")
      .getByRole("button", { name: "Schließen" })
      .click();
    await openNav(p);
    await p.getByRole("button", { name: "Aufgaben", exact: true }).click();
    await expect(
      p.getByText("Serverkosten prüfen", { exact: true }),
    ).toBeVisible();
    await shot(p, "tasks");
    await check(p, "tasks");
    await openNav(p);
    await p.getByRole("button", { name: "Profil und Einstellungen" }).click();
    await p.getByRole("menuitem", { name: "Einstellungen" }).click();
    await p.getByRole("button", { name: "Gedächtnis" }).click();
    await expect(
      p.getByText("Beträge in Euro", { exact: false }),
    ).toBeVisible();
    await shot(p, "memory");
    await check(p, "memory");
    await openNav(p);
    await p.getByRole("button", { name: "Verwaltung", exact: true }).click();
    await expect(p.getByText("Redaktion", { exact: true })).toBeVisible();
    await check(p, "admin");
    await shot(p, "connections");
    await p.getByRole("button", { name: "Gruppen", exact: true }).click();
    await p
      .getByRole("button", { name: "Gruppe bearbeiten Lokal", exact: true })
      .click();
    await expect(p.getByText("Funktionsrechte", { exact: true })).toBeVisible();
    await check(p, "permissions");
    await shot(p, "groups");
    await p.keyboard.press("Escape");
    await openNav(p);
    await p.getByRole("button", { name: "Bibliothek", exact: true }).click();
    await expect(
      p.getByText("Bericht.docx", { exact: true }).first(),
    ).toBeVisible();
    await shot(p, "library");
    await check(p, "library");
    if (small) {
      await p.getByRole("button", { name: "Neuer Chat", exact: true }).count();
      await openNav(p);
      await p.getByRole("button", { name: "Neuer Chat", exact: true }).click();
      await p
        .getByRole("button", { name: "Dokument erstellen", exact: true })
        .click();
      await p.getByRole("dialog").locator("select").selectOption("xlsx");
      await p.getByText("Beispiel „Kosten.xlsx“", { exact: false }).click();
      await p.getByRole("button", { name: "Erstellen und öffnen" }).click();
      await expect(p.locator('[data-cell="D5"]')).toContainText("3.300");
      await check(p, "mobile sheet");
      await shot(p, "sheet");
      await p.locator('[data-cell="C3"]').click();
      await p.getByRole("button", { name: "Mit KI bearbeiten" }).click();
      await expect(p.locator(".chiprow")).toContainText("Planung!C3");
      await p
        .locator(".composer textarea")
        .fill(
          "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
        );
      await p.locator(".composer textarea").press("Enter");
      await expect(p.locator(".docPane .diff:visible")).toHaveCount(4);
      await p
        .locator(".switch")
        .getByRole("button", { name: "Chat", exact: true })
        .click();
      await expect(
        p.getByRole("button", { name: "Änderungen prüfen" }),
      ).toBeVisible();
      await shot(p, "conversation");
      await p.getByRole("button", { name: "Änderungen prüfen" }).click();
      await expect(p.locator(".diff")).toHaveCount(4);
      await check(p, "mobile change");
      await shot(p, "office");
    }
    expect(errors).toEqual([]);
  });
}
test("accessibility and target widths", async ({ page: p }) => {
  test.setTimeout(100000);
  await login(p, "Lena");
  for (const [width, height] of [
    [360, 800],
    [768, 1024],
    [1366, 768],
    [1920, 1080],
    [683, 384],
  ]) {
    await p.setViewportSize({ width, height });
    await check(p, "chat " + width);
    await p.keyboard.press("Control+k");
    await expect(p.getByRole("dialog")).toBeVisible();
    await p.keyboard.press("Escape");
  }
  await p.setViewportSize({ width: 1366, height: 768 });
  const violations: Record<string, unknown> = {};
  async function axe(label: string) {
    // Measure the settled colours, not an arbitrary frame of the entry fade.
    await p.evaluate(async () => {
      await document.fonts.ready;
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
    const result = await new AxeBuilder({ page: p })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    violations[label] = result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      count: v.nodes.length,
      examples: v.nodes.slice(0, 3).map((n) => n.target),
    }));
  }
  await axe("home");
  await p.locator(".modelChoose").click();
  await p.getByRole("dialog").waitFor();
  await axe("models");
  await p.keyboard.press("Escape");
  await p.locator(".composer textarea").fill("Was kosten die Server?");
  await p.keyboard.press("Enter");
  await expect(p.locator(".prose")).toContainText("Arbeitsmappe");
  await axe("chat");
  await p.getByRole("button", { name: "Aufgaben", exact: true }).click();
  await p.getByText("Keine Aufgaben", { exact: false }).waitFor();
  await axe("tasks");
  mkdirSync(".local", { recursive: true });
  writeFileSync(".local/axe.json", JSON.stringify(violations, null, 2));
  for (const [name, items] of Object.entries(violations))
    expect.soft(items, name).toEqual([]);
});
test("keyboard, dark and English", async ({ page: p }) => {
  await login(p, "Max");
  await p.locator(".sidebar .profile").click();
  await p.getByRole("menuitem", { name: "Einstellungen" }).click();
  await p.getByLabel("Darstellung").selectOption("dark");
  await p
    .getByRole("combobox", { name: /^Bedienoberfläche/ })
    .selectOption("en");
  await p.locator("form .primary").click();
  await expect(p.locator("html")).toHaveAttribute("lang", "en");
  await p.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(p.locator("html")).toHaveAttribute("data-theme", "dark");
  await shot(p, "dark");
  await p.keyboard.press("Control+k");
  await expect(p.getByRole("dialog")).toBeVisible();
});

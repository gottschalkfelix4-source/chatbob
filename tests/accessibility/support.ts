import { expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

export const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
export const composer = (p: Page) =>
  p.getByRole("textbox", { name: "Nachricht", exact: true });

export async function isolate(p: Page) {
  await p.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === "http://127.0.0.1:18461"
      ? route.continue()
      : route.abort();
  });
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "mediaDevices", { value: undefined }),
  );
}

export async function audit(p: Page, view: string) {
  // Measure the rendered end state, not a random frame halfway through a
  // page or dialog fade. Keep animations enabled to exercise real transitions.
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const opening = document
      .getAnimations()
      .filter(
        (a) =>
          a.playState === "running" &&
          Number.isFinite(a.effect?.getComputedTiming().endTime),
      );
    await Promise.allSettled(opening.map((a) => a.finished));
  });
  const a = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const fail = a.violations.map((v) => ({
    rule: v.id,
    count: v.nodes.length,
    items: v.nodes.slice(0, 6).map((n) => n.target.join(" ")),
    example: v.nodes[0].failureSummary,
  }));
  console.log(view, JSON.stringify(fail));
  expect.soft(fail, view).toEqual([]);
}

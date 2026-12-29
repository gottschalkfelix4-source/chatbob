import { test, expect, type Locator } from "@playwright/test";
import { login } from "../ui/support";

// Capture a real local browser session. The pauses determine viewing time.
// No test account credentials, personal chat history or live providers.
test("Chatbob · Bedienung im Browser", async ({ page: p }) => {
  const size = { width: 1440, height: 900 };
  await p.setViewportSize(size);
  await login(p);
  const input = p.locator(".composer textarea");
  const button = (name: string) => p.getByRole("button", { name, exact: true });
  await expect(input).toBeEditable();
  await p.evaluate(() => document.fonts.ready);
  const pause = (ms: number) => p.waitForTimeout(ms);
  const click = async (el: Locator) => {
    await el.hover();
    await pause(390);
    await el.click();
  };
  await p.mouse.move(450, 650);
  await pause(400);
  await p.screencast.start({ path: ".local/motion/chatbob.webm", size });
  await p.screencast.showActions({
    cursor: "pointer",
    duration: 230,
    style: { title: "display:none" },
  });
  try {
    await pause(800);
    await click(p.locator(".modelChoose"));
    const slider = p.getByRole("slider", { name: "Denkaufwand" });
    await expect(slider).toBeVisible();
    await pause(430);
    const r = (await slider.boundingBox())!;
    const move = (ratio: number, steps: number) =>
      p.mouse.move(r.x + 14 + ratio * (r.width - 28), r.y + 18, { steps });
    await move(2 / 3, 6);
    await p.mouse.down();
    await move(0.3, 15);
    await move(1, 23);
    await p.mouse.up();
    await pause(580);
    await click(p.getByRole("button", { name: /Modell auswählen/ }));
    await pause(660);
    await click(input);
    await input.pressSequentially(
      "Wie plane ich das Budget für die neuen Server?",
      { delay: 31 },
    );
    await pause(430);
    await click(button("Senden"));
    await p.mouse.move(355, 710, { steps: 10 });
    await expect(p.locator(".reply .prose")).toContainText("3.300", {
      timeout: 14000,
    });
    await pause(1250);
    await click(button("Anhänge und Werkzeuge"));
    const incoming = p.waitForEvent("filechooser");
    await click(button("Fotos & Dateien hinzufügen"));
    await (await incoming).setFiles("tests/fixtures/Kosten.xlsx");
    await expect(p.locator(".chiprow .fileTagOpen")).toContainText(
      "Kosten.xlsx",
    );
    await expect(p.locator(".docPane:visible")).toHaveCount(0);
    await pause(800);
    await click(input);
    await input.pressSequentially("Erhöhe den Speicherpreis um zehn Prozent.", {
      delay: 31,
    });
    await expect(p.locator(".chiprow")).toContainText("Bearbeiten");
    await pause(500);
    await click(button("Senden"));
    const approval = p
      .locator(".transfer")
      .getByRole("button", { name: /Senden/ });
    await expect(
      p.locator(".docPane:visible").or(approval).first(),
    ).toBeVisible({ timeout: 8000 });
    if (await approval.isVisible()) await click(approval);
    await p.mouse.move(345, 650, { steps: 10 });
    await expect(
      p.locator(".diff ins").filter({ hasText: "3360" }),
    ).toHaveCount(2, { timeout: 14000 });
    await pause(1300);
    await click(
      p
        .locator("footer")
        .getByRole("button", { name: "Bearbeiten", exact: true }),
    );
    await expect(p.locator('.editor [data-cell="D5"]')).toContainText("3.360");
    await pause(1900);
  } finally {
    await p.screencast.stop();
  }
});

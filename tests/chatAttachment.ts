import { expect, type Locator, type Page } from "@playwright/test";

// setInputFiles bypasses the visible controls. Wait for the draft like a
// person opening the file chooser, including immediately after login/reload.
export async function addChatFiles(
  page: Page,
  files: Parameters<Locator["setInputFiles"]>[0],
) {
  await expect(page.locator(".composer textarea")).toBeEditable();
  await page.locator(".chat input[type=file][multiple]").setInputFiles(files);
}

// Only the clickable attachment in the current draft. Sent messages, upload
// progress placeholders and a different document tab must not match.
export const attachment = (page: Page, name: string) =>
  page.locator(".chiprow .fileTagOpen").filter({
    has: page.getByText(name, { exact: true }),
  });

export async function attachedInChat(page: Page, name: string) {
  const button = attachment(page, name);
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(page.locator(".docPane")).toHaveCount(0);
  return button;
}

export async function openAttachment(page: Page, name: string) {
  await (await attachedInChat(page, name)).click();
  await expect(page.locator(".docPane .docHead:visible")).toContainText(name);
}

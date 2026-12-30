// Optional second browser identity for preview_model.mjs. No external delivery.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { expect } from "@playwright/test";

const base = "http://localhost:18190/vorschau/";
const api = base + "api/";
const headers = { "X-Chatbob": "1" };

async function submit(client, path, body) {
  const request = await client.request.post(api + path, { headers, ...body });
  assert(request.ok(), path + " " + request.status());
  return request.json();
}

async function get(client, path) {
  const request = await client.request.get(api + path, { headers });
  assert(request.ok(), path + " " + request.status());
  return request.json();
}

async function denied(client, path) {
  const response = await client.request.get(api + path, {
    headers,
    maxRedirects: 0,
  });
  assert(
    [403, 404].includes(response.status()),
    "Unexpected access to " + path.split("/").at(-1),
  );
}

export async function beginPair(browser, owner, output) {
  assert.equal(new URL(owner.url()).origin, new URL(base).origin);
  const peer = await browser.newPage({
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    viewport: { width: 1366, height: 768 },
    serviceWorkers: "block",
    permissions: [],
  });
  await peer.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(base).origin
      ? route.continue()
      : route.abort(),
  );
  const group = await submit(owner, "admin/groups", {
    data: {
      name: "Prüfgruppe",
      rights: ["chat", "office", "upload", "export", "knowledge", "tasks"],
    },
  });
  const credentials = {
    email: "lena@example.test",
    password: randomBytes(23).toString("base64url") + "!1aA",
  };
  const user = await submit(owner, "admin/accounts", {
    data: { ...credentials, name: "Lena", groups: [group.id] },
  });
  await submit(peer, "login", { data: credentials });
  assert.equal((await get(peer, "boot")).user.id, user.id);
  assert.deepEqual((await get(peer, "catalog")).models, []);
  const note = await submit(peer, "files", {
    multipart: {
      file: {
        name: "Hinweis.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Dieser Hinweis bleibt bei Lena.", "utf8"),
      },
    },
  });
  await denied(owner, "files/" + note.id + "/view");
  await peer.goto(base);
  const library = peer.getByRole("button", { name: "Bibliothek", exact: true });
  await library.click();
  const catalog = peer.locator(".libraryEntries");
  await expect(catalog).toContainText("Hinweis.txt");
  await expect(catalog).not.toContainText("Kosten.xlsx");
  console.log("Second account has its own file and cannot use private model");
  const taskList = () => get(peer, "tasks");
  const privateFile = async (id) => {
    await denied(peer, "files/" + id + "/view");
    await denied(peer, "files/" + id + "/download");
    assert.deepEqual(await taskList(), []);
    await expect(catalog).not.toContainText("Kosten.xlsx");
  };
  return {
    privateFile,
    async share(id) {
      await privateFile(id);
      await owner
        .getByRole("button", { name: "Chat", exact: true })
        .first()
        .click();
      const head = owner.locator(".docHead:visible");
      await expect(head).toContainText("v3");
      const share = head.getByRole("button", { name: "Teilen", exact: true });
      const dialog = owner.getByRole("dialog");
      await share.click();
      await dialog
        .getByLabel("Empfänger")
        .selectOption({ label: "Konto · Lena" });
      await dialog.getByLabel("Berechtigung").selectOption("view");
      await dialog.getByText("Inhalt und Auswirkungen geprüft").click();
      await privateFile(id);
      await dialog.getByRole("button", { name: "Teilen", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const sheet = (await get(peer, "files/" + id + "/view")).view.sheets[0];
      assert.equal(sheet.cells.B3.value, 5);
      assert.equal(sheet.cells.D5.value, 3525);
      await denied(peer, "files/" + id + "/download?rev=3");
      assert.deepEqual(await taskList(), []);
      assert.deepEqual((await get(peer, "catalog")).models, []);
      await peer
        .getByRole("button", { name: "Chat", exact: true })
        .first()
        .click();
      await library.click();
      const attempts = [];
      peer.on("request", (request) => {
        const path = decodeURIComponent(new URL(request.url()).pathname);
        if (path.endsWith("/drafts/edit:" + id)) attempts.push(path);
      });
      await catalog.getByText("Kosten.xlsx", { exact: true }).click();
      await expect(peer.locator(".docHead:visible")).toContainText("v3");
      const total = peer.locator('.workGrid:visible [data-cell="D5"]');
      await expect(total).toContainText("3.525");
      const pane = peer.locator(".docPane");
      await expect(pane.getByRole("alert")).toHaveCount(0);
      await expect(pane.locator(".docFoot")).toContainText("Nur anzeigen");
      for (const name of [
        "Tabellen analysieren",
        "Im Chat fragen",
        "Mit KI bearbeiten",
      ])
        await expect(
          pane.getByRole("button", { name, exact: true }),
        ).toHaveCount(0);
      assert.deepEqual(attempts, []);
      await denied(peer, "drafts/edit:" + id);
      await expect(
        peer.getByLabel("Formelzeile", { exact: true }),
      ).toHaveAttribute("readonly", "");
      await expect(
        peer.locator(".docHead").getByRole("button", { name: "Herunterladen" }),
      ).toHaveCount(0);
      await peer.screenshot({
        path: resolve(output, "model-peer-view.png"),
        animations: "disabled",
      });
      await share.click();
      await dialog.getByRole("button", { name: "Widerrufen" }).click();
      await expect(
        dialog.getByRole("button", { name: "Widerrufen" }),
      ).toHaveCount(0);
      await denied(peer, "files/" + id + "/view");
      await denied(peer, "files/" + id + "/download?rev=3");
      await expect(total).toHaveCount(0, { timeout: 16000 });
      // Only one file is open here. The tab strip is used from two files on.
      assert.deepEqual(attempts, []);
      await expect(pane.getByRole("alert")).toContainText(
        "Eintrag nicht verfügbar",
      );
      await expect(pane).not.toContainText(/Kosten|3\.525|Speicher/);
      await expect(pane.locator(".workGrid")).toHaveCount(0);
      await peer.screenshot({
        path: resolve(output, "model-peer-revoked.png"),
        animations: "disabled",
      });
      assert.deepEqual(await taskList(), []);
      assert.deepEqual(await get(peer, "notifications"), []);
      await pane
        .getByRole("button", { name: "Schließen", exact: true })
        .click();
      await library.click();
      await expect(catalog).toContainText("Hinweis.txt");
      await expect(catalog).not.toContainText("Kosten.xlsx");
      await catalog.getByText("Hinweis.txt", { exact: true }).click();
      await expect(peer.locator(".docHead:visible")).toContainText("Hinweis");
      console.log(
        "View-only grant, denied download, private task, revocation and own file checked",
      );
      await peer.close();
    },
  };
}

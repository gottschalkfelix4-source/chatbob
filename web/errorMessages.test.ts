import { describe, expect, it } from "vitest";
import { displayError } from "./errorMessages";

describe("Localized diagnostics", () => {
  it.each([
    [
      "Verarbeitung fehlgeschlagen · aabb00cc1122",
      "Processing failed · aabb00cc1122",
    ],
    [
      "HTTP 401 · Zugangsdaten ungültig · Schlüssel in Verbindungen prüfen · 2222dddd1234",
      "HTTP 401 · Invalid credentials · check the key in Connections · 2222dddd1234",
    ],
    ["Bitte Anmeldung erneut bestätigen", "Confirm your sign-in again"],
    [
      "Eingabe prüfen · body.payload, query.limit",
      "Check the input · body.payload, query.limit",
    ],
    ["Funktionsrecht fehlt · voice", "Missing permission · voice"],
    [
      "Konto · Kontingent messages (8 + 1 > 8)",
      "Account · Quota messages (8 + 1 > 8)",
    ],
    [
      "Team · Research · Speicherlimit erreicht",
      "Team · Research · Storage limit reached",
    ],
    [
      "Alpha · Kosten unbekannt, hartes Limit aktiv",
      "Alpha · Cost unknown, hard limit enabled",
    ],
    [
      "2031-10-26 02:30 · Zeit ist doppeldeutig · erste oder zweite Uhrzeit wählen",
      "2031-10-26 02:30 · This time occurs twice. Choose the first or second occurrence.",
    ],
    [
      "Kontext zu klein · Eingabe ≤ 4300, verfügbar 4096, für die Ausgabe bleiben 0 Tokens. Auswahl verkleinern oder Modell wechseln.",
      "Context too small · input ≤ 4300, available 4096, 0 tokens left for output. Reduce the selection or switch models.",
    ],
    [
      "Keine Sprache erkannt · bisheriger Text bleibt erhalten",
      "No speech detected · your existing text is unchanged",
    ],
  ])("localizes %s without losing parameters", (de, en) => {
    expect(displayError(de, "en")).toBe(en);
    expect(displayError(en, "en")).toBe(en);
    expect(displayError(de, "de")).toBe(de);
  });
  it("supports changing sign-in language while the error is visible", () => {
    expect(displayError("Invalid credentials or code", "de")).toBe(
      "Anmeldedaten oder Code ungültig",
    );
    expect(displayError("Failed to fetch", "de")).toContain("Netzwerk");
  });
  it.each([
    "<b>Kein Zugriff</b>",
    "Unbekannt · Kein Zugriff",
    "Unknown service · deadbeef1234",
    "__proto__",
    "constructor",
    "toString",
    "HTTP 403 · custom",
    "Document: Zugriff · 002233445566",
  ])("does not rewrite unknown details %s", (m) => {
    expect(displayError(m, "en")).toBe(m);
    expect(displayError(m, "de")).toBe(m);
  });
});

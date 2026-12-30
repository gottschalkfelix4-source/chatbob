import { describe, it, expect } from "vitest";
import {
  reviewFile,
  selectionRequest,
  watchIntent,
  taskSource,
  matchTask,
  taskChange,
} from "./taskIntent";
import { isTaskRequest, movedStart, parseTask } from "./taskSchedule";
const tz = "Europe/Berlin";
const now = new Date("2027-01-03T08:30:00Z");
const parse = (text: string) => parseTask(text, tz, now);
const report = { id: "report", name: "Kosten.xlsx" };
const roster = { id: "staff", name: "Personalplanung.xlsx" };
describe("Dateibezug nach dem Wechsel vom Sprachchat zur Tastatur", () => {
  const review =
    "Erinnere mich am nächsten Werktag um 9 Uhr an die Kostenkontrolle.";
  it("verwendet den aktuellen Stand der geöffneten Bezugsdatei", () => {
    const saved = { ...report, rev: 3 };
    for (const text of [
      review,
      "Erinnere mich morgen an die Kontrolle",
      "Erinnere mich morgen an diese Tabelle",
      "Remind me to review this workbook",
    ])
      expect(reviewFile(text, saved, [report])).toBe(saved);
  });
  it("übernimmt keine mehrdeutige, entfernte oder geschlossene Datei", () => {
    expect(reviewFile(review, report, [report, roster])).toBeUndefined();
    expect(reviewFile(review, report, [])).toBeUndefined();
    expect(reviewFile(review, undefined, [report])).toBeUndefined();
    expect(reviewFile(review, roster, [report])).toBeUndefined();
    expect(reviewFile(review, roster, [roster])).toBeUndefined();
  });
  it.each([
    "Erinnere mich morgen an den Zahnarzt",
    "Erinnere mich morgen an die Fahrkartenkontrolle",
    "Erinnere mich morgen an die Kontrolle beim Arzt",
    "Erinnere mich morgen an Personalplanung.xlsx und an die Kontrolle",
    "Erinnere mich bei https://example.invalid an die Kontrolle",
  ])("verknüpft keine fremde Aufgabe: %s", (text) => {
    expect(reviewFile(text, report, [report])).toBeUndefined();
  });
});
describe("Änderungen an einer Bezugsdatei", () => {
  it.each([
    "Prüfe jeden Freitag um neun Uhr, ob sich die markierte Zelle geändert hat. Melde dich nur bei Änderungen.",
    "Prüfe jeden Freitag um 9 Uhr, ob sich die markierten Zellen geändert haben und melde dich nur bei Änderungen.",
    "Prüfe jeden Freitag, ob sich die Quelle geändert hat, und melde dich nur bei Änderungen",
    "Kontrolliere freitags um neun die Datei und informiere mich nur, wenn sich etwas ändert",
    "Beobachte „Kosten.xlsx“ jeden Freitag um 9 Uhr auf Änderungen",
    "Überwache die Tabelle jeden Freitag gegen neun und gib mir Bescheid, falls es Änderungen gibt.",
    "Prüfe jeden Freitag um 9 Uhr, ob sich die Quelle geändert hat.",
    "Kannst du jeden Freitag prüfen, ob sich die Quelle geändert hat?",
    "Schau jeden Freitag nach, ob sich die Datei geändert hat.",
  ])("lädt die Freitagsprüfung lokal vor: %s", (text) => {
    expect(isTaskRequest(text)).toBe(true);
    expect(parse(text)).toMatchObject({
      invalid: false,
      schedule: {
        start: "2027-01-08T09:00",
        repeat: "weekly",
        changesOnly: true,
        weekdays: [4],
      },
    });
  });
  it.each([
    "Beobachte die Auswahl",
    "Benachrichtige mich, sobald sich dieser Absatz ändert",
    "Monitor the selected range",
    "Beobachte Zelle B3",
    "Überwache D5",
    "Monitor cell B twelve",
    "Beobachte Zellbereich B zwei bis D vier",
  ])("plant nur für eine markierte Stelle: %s", (text) => {
    expect(selectionRequest(text)).toBe(true);
    expect(isTaskRequest(text)).toBe(true);
    expect(parse(text)).toMatchObject({
      invalid: false,
      schedule: { repeat: "event" },
    });
    expect(taskSource(text, [report], [])).toBe(report.id);
  });
  it("erkennt eine gleichnamige Datei und eine sofortige Nachfrage", () => {
    expect(selectionRequest("Überwache Auswahl.xlsx")).toBe(false);
    expect(
      isTaskRequest("Prüfe, ob sich die markierte Zelle geändert hat."),
    ).toBe(false);
    expect(isTaskRequest("Warum hat sich die markierte Zelle geändert?")).toBe(
      false,
    );
    expect(
      taskSource("Beobachte die Auswahl", [report, roster], []),
    ).toBeUndefined();
  });
  it("kennzeichnet 9 Uhr ausschließlich als Vorschlag", () => {
    expect(
      parse("Prüfe jeden Freitag die Datei auf Änderungen").suggestedTime,
    ).toBe(true);
    expect(
      parse("Prüfe jeden Freitag um 9 Uhr die Datei auf Änderungen")
        .suggestedTime,
    ).toBe(false);
    expect(
      parse("Prüfe jeden Freitag um acht oder neun die Datei auf Änderungen")
        .invalid,
    ).toBe(true);
    expect(parse("Erinnere mich morgen an die Datei").invalid).toBe(true);
  });
  it.each([
    [
      "Melde dich morgen um zehn Uhr, wenn sich die Datei geändert hat",
      "2027-01-04T10:00",
      false,
    ],
    [
      "Benachrichtige mich am Freitag, falls sich die Datei geändert hat",
      "2027-01-08T09:00",
      true,
    ],
    [
      "Prüfe morgen um zehn Uhr, ob sich die Datei geändert hat",
      "2027-01-04T10:00",
      false,
    ],
    [
      "Prüfe in dreißig Minuten die Quelle auf Änderungen",
      "2027-01-03T10:00",
      false,
    ],
    [
      "Prüfe am Freitag um 14:15 die Datei auf Änderungen",
      "2027-01-08T14:15",
      false,
    ],
    ["Prüfe übermorgen die Datei auf Änderungen", "2027-01-05T09:00", true],
    [
      "Kannst du morgen um sieben prüfen, ob der Vertrag geändert wurde?",
      "2027-01-04T07:00",
      false,
    ],
  ])(
    "prüft eine Änderung zu genau einem Termin: %s",
    (text, start, suggestedTime) => {
      expect(isTaskRequest(text)).toBe(true);
      expect(parse(text)).toMatchObject({
        invalid: false,
        suggestedTime,
        schedule: { start, repeat: "once", changesOnly: true },
      });
    },
  );
  it.each([
    "Sag mir Bescheid, sobald sich diese Datei ändert.",
    "Informiere mich bei jeder neuen Version der Datei.",
    "Benachrichtige mich, wenn der Anhang aktualisiert wird.",
    "Beobachte die Datei Kosten.xlsx auf Änderungen.",
    "Gib mir Bescheid, wenn sich die Quelle ändert.",
    "Erinnere mich bei neuer Dateiversion",
    "Kannst du mich benachrichtigen, wenn sich die Quelle ändert?",
    "Sobald sich diese Datei ändert, sag mir Bescheid.",
    "Überwache Budget.xlsx",
    "Sag mir ab morgen Bescheid, sobald sich diese Datei ändert.",
  ])("beobachtet neue Versionen: %s", (text) => {
    expect(isTaskRequest(text)).toBe(true);
    expect(parse(text)).toMatchObject({
      invalid: false,
      schedule: { repeat: "event", changesOnly: false },
    });
  });
  it("berücksichtigt Dateinamen getrennt von Zeitangaben", () => {
    expect(
      parse("Prüfe täglich um 17 Uhr „Freitag.xlsx“ auf Änderungen.").schedule,
    ).toMatchObject({ repeat: "daily", start: "2027-01-03T17:00" });
    expect(
      parse(
        "Prüfe täglich um fünfzehn Uhr, ob sich die Datei geändert hat, und melde dich auch wenn nichts passiert ist.",
      ).schedule.changesOnly,
    ).toBe(false);
  });
  it.each([
    "Prüfe, ob sich diese Datei geändert hat.",
    "Sag mir, ob sich die Datei geändert hat.",
    "Prüfe ob die Aufgabe täglich läuft",
    "Merk dir, dass ich montags frei habe",
    "Erstelle eine Datei mit dem Titel Erinnerung",
    "Bearbeite die Tabelle",
    "Verschiebe die Spalte A auf B",
    "Prüfe die Liste auf Änderungen",
    "Prüfe Freitag.xlsx auf Änderungen",
    "Prüfe die Datei, um Änderungen zu sehen",
    "Prüfe, ob sich die Datei am Freitag geändert hat",
    "Verschiebe die Aufgabe in der Tabelle auf morgen",
    "Ändere die Aufgabe im Dokument",
    "Schreibe mir, wenn sich die Datei ändert, wie wir die Kunden informieren",
  ])(
    "sendet die allgemeine Frage nicht an die Aufgabenverwaltung: %s",
    (text) => {
      expect(isTaskRequest(text)).toBe(false);
    },
  );
  it("erkennt nur eindeutige eigene Quellen", () => {
    const weekday = { id: "day", name: "Freitag.xlsx" };
    expect(
      taskSource(
        "Prüfe jeden Freitag, ob sich die Quelle geändert hat",
        [],
        [weekday],
      ),
    ).toBeUndefined();
    expect(
      taskSource(
        "Prüfe jeden Freitag, ob sich die Datei Freitag.xlsx geändert hat",
        [],
        [weekday],
      ),
    ).toBe(weekday.id);
    expect(
      taskSource(
        "Prüfe die Datei Freitag auf Änderungen",
        [weekday, report],
        [],
      ),
    ).toBe(weekday.id);
    expect(
      taskSource(
        "Prüfe die Quelle freitags um 13 Uhr auf Änderungen",
        [report],
        [],
      ),
    ).toBe(report.id);
    expect(
      taskSource(
        "Prüfe die Quelle freitags um 13 Uhr auf Änderungen",
        [report, roster],
        [],
      ),
    ).toBeUndefined();
    expect(
      taskSource(
        "Prüfe Personalplanung.xlsx freitags um 13 Uhr auf Änderungen",
        [report, roster],
        [],
      ),
    ).toBe(roster.id);
    expect(
      taskSource(
        "Prüfe Personalplanung.xlsx freitags um 13 Uhr auf Änderungen",
        [report],
        [roster],
      ),
    ).toBeUndefined();
    expect(
      taskSource(
        "Prüfe Personalplanung.xlsx jeden Freitag um 9 auf Änderungen",
        [],
        [report, roster],
      ),
    ).toBe(roster.id);
    expect(
      taskSource(
        "Prüfe die Personalplanung freitags um 13 Uhr auf Änderungen",
        [],
        [report, roster],
      ),
    ).toBe(roster.id);
    expect(
      taskSource(
        "Prüfe Kosten.xlsx freitags um 13 Uhr auf Änderungen",
        [],
        [report, { ...report, id: "other" }],
      ),
    ).toBeUndefined();
    expect(
      taskSource(
        "Prüfe Kosten.xlsx freitags um 13 Uhr auf Änderungen",
        [],
        [report],
        false,
      ),
    ).toBeUndefined();
    const text =
      "Beobachte die Webseite https://example.invalid freitags auf Änderungen.";
    expect(watchIntent(text).external).toBe(true);
    expect(taskSource(text, [report], [])).toBeUndefined();
    expect(
      taskSource("Beobachte die Datei Fremd auf Änderungen", [report], []),
    ).toBeUndefined();
    expect(
      taskSource("Überwache Kosten Punkt xlsx", [report, roster], []),
    ).toBe(report.id);
  });
});
describe("Termin korrigieren", () => {
  const existing = Date.parse("2027-01-08T08:00:00Z");
  it.each([
    [
      "Verschiebe die Erinnerung an den Bericht auf Freitag um neun",
      "den Bericht",
      "Freitag um neun",
    ],
    [
      "Ändere die Erinnerung an den Bericht auf Freitag um sieben",
      "den Bericht",
      "Freitag um sieben",
    ],
    [
      "Schiebe die Aufgabe „Bericht“ um eine Stunde nach hinten",
      "Bericht",
      "um eine Stunde nach hinten",
    ],
    [
      "Verschieb bitte meinen Termin „Kosten“ um zwanzig Minuten",
      "Kosten",
      "um zwanzig Minuten",
    ],
    [
      "Kannst du die Aufgabe Personalplanung auf morgen um halb zehn verschieben?",
      "Personalplanung",
      "morgen um halb zehn",
    ],
    [
      "Verschiebe die Erinnerung für den Bericht auf Freitag",
      "den Bericht",
      "Freitag",
    ],
    [
      "Verlege die Erinnerung an den Bericht auf übermorgen",
      "den Bericht",
      "übermorgen",
    ],
  ])("öffnet nur eine Vorschau: %s", (text, title, when) => {
    expect(isTaskRequest(text)).toBe(true);
    expect(taskChange(text)).toEqual({ action: "move", title, when });
  });
  it("öffnet die Bearbeitung nur bei eindeutiger Übereinstimmung", () => {
    expect(taskChange("Bearbeite die Erinnerung an den Bericht")).toEqual({
      action: "edit",
      title: "den Bericht",
      when: "",
    });
    const a = { id: "a", title: "den Bericht" };
    expect(matchTask("Bericht", [a])).toBe("a");
    expect(matchTask("Bericht", [a, { ...a, id: "b" }])).toBeUndefined();
    expect(
      matchTask("Bericht", [{ id: "b", title: "den Bericht prüfen" }]),
    ).toBeUndefined();
    expect(matchTask("", [a])).toBeUndefined();
    expect(parse("Erinnere mich an den Bericht morgen um 8 Uhr").title).toBe(
      "den Bericht",
    );
    expect(
      parse("Erinnere mich an den Bericht am Freitag um halb neun").title,
    ).toBe("den Bericht");
    expect(
      parse("Erinnere mich in 30 Minuten an den Bericht von morgen").title,
    ).toBe("den Bericht von morgen");
  });
  it.each([
    ["um zwanzig Minuten", "2027-01-08T09:20"],
    ["um zwanzig Minuten früher", "2027-01-08T08:40"],
    ["um eine Stunde nach vorne", "2027-01-08T08:00"],
    ["in zwanzig Minuten", "2027-01-03T09:50"],
    ["um halb zehn", "2027-01-08T09:30"],
    ["Freitag um 17 Uhr", "2027-01-08T17:00"],
    ["morgen um acht", "2027-01-04T08:00"],
    ["morgen", "2027-01-04T09:00"],
    ["übermorgen", "2027-01-05T09:00"],
    ["nächsten Montag", "2027-01-04T09:00"],
    ["nächsten Werktag", "2027-01-04T09:00"],
    ["am 19. Februar", "2027-02-19T09:00"],
    ["am 02.03.2027", "2027-03-02T09:00"],
    ["2027-03-02", "2027-03-02T09:00"],
    ["am 31. Februar", ""],
    ["morgen oder Freitag", ""],
    ["morgen um acht oder neun", ""],
    ["morgen um neun Londoner Zeit", ""],
  ])("rechnet die Eingabe lokal und unverbindlich: %s", (when, start) => {
    expect(movedStart(when, tz, existing, now)).toBe(start);
  });
});

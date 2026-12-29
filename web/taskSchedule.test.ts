import { it, expect } from "vitest";
import {
  displayWeekdays,
  nextWorkdayStart,
  parseTask,
  wallTime,
  isTaskRequest,
} from "./taskSchedule";

const berlin = "Europe/Berlin";
const monday = new Date("2026-03-23T06:10:00Z");
const parse = (text: string) => parseTask(text, berlin, monday);
it("treats the next workday as a single date in the user's zone", () => {
  const friday = new Date("2026-03-27T13:10:00Z");
  const once = parseTask(
    "Erinnere mich am nächsten Werktag um 8 Uhr an die Kontrolle",
    berlin,
    friday,
  );
  expect(once).toMatchObject({
    nextWorkday: true,
    invalid: false,
    workdays: false,
    title: "die Kontrolle",
    schedule: { repeat: "once", weekdays: [], start: "2026-03-30T08:00" },
  });
  expect(nextWorkdayStart(friday, berlin, "08:00", 6)).toBe("2026-03-28T08:00");
  expect(
    nextWorkdayStart(friday, berlin, "08:00", 5, ["2026-03-30", "2026-03-31"]),
  ).toBe("2026-04-01T08:00");
  const early = new Date("2026-03-26T23:10:00Z");
  expect(nextWorkdayStart(early, "America/New_York", "18:00")).toBe(
    "2026-03-27T18:00",
  );
  expect(nextWorkdayStart(early, berlin, "18:00")).toBe("2026-03-30T18:00");
  const autumn = new Date("2026-10-23T12:00:00Z");
  expect(
    parseTask("Remind me next business day at 3 pm to review", berlin, autumn)
      .schedule.start,
  ).toBe("2026-10-26T15:00");
  expect(
    parse("Erinnere mich am nächsten Arbeitstag an die Kontrolle"),
  ).toMatchObject({
    suggestedTime: true,
    schedule: { start: "2026-03-24T09:00", repeat: "once" },
  });
  expect(
    parse("Erinnere mich am nächsten Werktag um 10 Uhr außer am 24.03.2026")
      .schedule.start,
  ).toBe("2026-03-25T10:00");
  for (const text of [
    "morgen am nächsten Werktag",
    "am nächsten Werktag um 25 Uhr",
    "am nächsten Werktag oder am Freitag um 10 Uhr",
    "wöchentlich am nächsten Werktag um 7 Uhr",
  ])
    expect(parse("Erinnere mich " + text).invalid, text).toBe(true);
  expect(
    parse("Erinnere mich werktags um 8 Uhr an die Kontrolle"),
  ).toMatchObject({
    workdays: true,
    nextWorkday: false,
    schedule: { repeat: "weekly" },
  });
});
it("routes explicit reminders and recurring checks but no ad hoc requests", () => {
  for (const s of [
    "Bitte erinnere mich morgen",
    "Erinner mich um 8 Uhr",
    "Kannst du mich morgen an Kaffee erinnern?",
    "Lege eine Erinnerung für morgen an",
    "Prüfe jeden Freitag die Quelle",
    "Kontrolliere alle zwei Stunden die Datei",
    "Überwache monatlich die Quelle",
    "Check every Thursday",
    "Check every 5 minutes",
  ])
    expect(isTaskRequest(s), s).toBe(true);
  for (const s of [
    "Merk dir, dass ich montags frei habe",
    "Prüfe jede Zeile",
    "Prüfe alle 5 Tabellen",
    "Prüfe jeden Eintrag",
    "Check every file",
    "Prüfe den Bericht",
    "Kannst du mich verstehen?",
  ])
    expect(isTaskRequest(s), s).toBe(false);
});
it("recognizes speech and real elapsed time as well as local calendar days", () => {
  for (const [text, start] of [
    ["übermorgen um halb neun", "2026-03-25T08:30"],
    ["morgen um Viertel vor acht", "2026-03-24T07:45"],
    ["in einer halben Stunde", "2026-03-23T07:40"],
    ["in zwei Wochen um 18:20 Uhr", "2026-04-06T18:20"],
    ["am 2. April 2026 um 15 Uhr", "2026-04-02T15:00"],
    ["am 2. Januar um 8 Uhr", "2027-01-02T08:00"],
    ["am 2026-06-30 um 9 Uhr", "2026-06-30T09:00"],
  ])
    expect(
      parse("Erinnere mich " + text + " an den Tee").schedule.start,
      text,
    ).toBe(start);
});
it("keeps bounds, lists of exceptions and weekday ranges separate", () => {
  expect(parse("jeden zweiten Dienstag um 8 Uhr").schedule).toMatchObject({
    interval: 2,
    repeat: "weekly",
    weekdays: [1],
    start: "2026-03-24T08:00",
  });
  const task = parse(
    "Erinnere mich Montag bis Freitag ab 01.04.2026 bis einschließlich 30.06.2026 außer am 03.04.2026 und 06.04.2026 um 8 Uhr an den Bericht",
  );
  expect(task.invalid).toBe(false);
  expect(task.schedule).toMatchObject({
    repeat: "weekly",
    weekdays: [0, 1, 2, 3, 4],
    start: "2026-04-01T08:00",
    until: "2026-06-30T23:59",
    exceptDates: ["2026-04-03", "2026-04-06"],
  });
  expect(
    parse("täglich außer samstags und sonntags um 09:00").schedule,
  ).toMatchObject({
    repeat: "weekly",
    weekdays: [0, 1, 2, 3, 4],
    start: "2026-03-23T09:00",
  });
  expect(parse("freitags bis montags um 16 Uhr").schedule.weekdays).toEqual([
    0, 4, 5, 6,
  ]);
  expect(
    parse("alle zwei Wochen dienstags und donnerstags um 14 Uhr").schedule,
  ).toMatchObject({
    repeat: "weekly",
    weekdays: [1, 3],
    interval: 2,
    start: "2026-03-24T14:00",
  });
});
it("distinguishes a numbered day from the final day of every month", () => {
  for (const [text, monthDay] of [
    ["monatlich am 31.", 31],
    ["jeden 15. des Monats", 15],
    ["am Monatsende", -1],
    ["am letzten Tag des Monats", -1],
    ["am Monatsanfang", 1],
  ] as const) {
    const result = parse("Erinnere mich " + text + " um 9 Uhr an die Rechnung");
    expect(result.invalid, text).toBe(false);
    expect(result.schedule).toMatchObject({ repeat: "monthly", monthDay });
  }
});
it("requests clarification for unsafe assumptions", () => {
  for (const text of [
    "täglich außer Feiertagen um 9 Uhr",
    "am 31. April 2026 um 8 Uhr",
    "Montag oder Dienstag um 10 Uhr",
    "täglich und wöchentlich um 10 Uhr",
    "morgen",
    "monatlich am 32. um 8 Uhr",
    "alle 5001 Stunden",
    "heute um 5 Uhr",
    "ab 19.04.2026 bis 01.04.2026 um 9 Uhr",
    "montags um 8 Uhr und 10 Uhr",
  ]) {
    const result = parse("Erinnere mich " + text);
    expect(result.invalid, text).toBe(true);
    expect(result.schedule.start, text).toBe("");
  }
});
it("orders weekdays for display without changing stored Monday-based indices", () => {
  const schedule = parse(
    "Remind me every Sunday, Monday and Wednesday at 9 am",
  ).schedule;
  expect(schedule.weekdays).toEqual([0, 2, 6]);
  const saved = JSON.stringify(schedule);
  Object.freeze(schedule.weekdays);
  expect(displayWeekdays("sunday", schedule.weekdays)).toEqual([6, 0, 2]);
  expect(displayWeekdays("monday", schedule.weekdays)).toEqual([0, 2, 6]);
  expect(displayWeekdays("sunday")).toEqual([6, 0, 1, 2, 3, 4, 5]);
  expect(displayWeekdays()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(JSON.stringify(schedule)).toBe(saved);
});
it("interprets an upcoming weekday once and keeps the local hour", () => {
  const { title, schedule } = parse(
    "Erinnere mich Montag um 8 Uhr an den Bericht",
  );
  expect(title).toBe("den Bericht");
  expect(schedule).toMatchObject({
    repeat: "once",
    start: "2026-03-23T08:00",
    zone: berlin,
  });
  expect(parse("Remind me Monday at 6 am to report").schedule.start).toBe(
    "2026-03-30T06:00",
  );
});
it("distinguishes weekly file checks, authenticated file events and workday clarification", () => {
  expect(
    parse(
      "Prüfe jeden Freitag, ob sich die Quelle geändert hat, und melde dich nur bei Änderungen",
    ).schedule,
  ).toMatchObject({ repeat: "weekly", weekdays: [4], changesOnly: true });
  expect(parse("Erinnere mich bei neuer Dateiversion").schedule.repeat).toBe(
    "event",
  );
  const work = parse("Erinnere mich werktags um 8 Uhr an den Bericht");
  expect(work.workdays).toBe(true);
  expect(work.schedule.weekdays).toEqual([]);
  expect(
    parse("Remind me every Tuesday and Thursday at 2:30 pm to read").schedule,
  ).toMatchObject({ start: "2026-03-24T14:30", weekdays: [1, 3] });
});
it("asks for dates and times that contradict each other", () => {
  for (const text of [
    "am 31.02.2027",
    "morgen Montag um 8 Uhr",
    "Freitag am 23.03.2026",
    "in 25 Minuten um 8 Uhr",
    "um 25 Uhr",
    "um 8 Uhr und um 9 Uhr",
  ]) {
    const choice = parse("Erinnere mich " + text);
    expect(choice.invalid, text).toBe(true);
    expect(choice.schedule.start).toBe("");
  }
});
it("handles relative times across DST and hour intervals", () => {
  const now = new Date("2026-03-29T00:50:00Z");
  expect(wallTime(now, berlin)).toBe("2026-03-29T01:50");
  expect(
    parseTask("Erinnere mich in 20 Minuten an den Tee", berlin, now).schedule
      .start,
  ).toBe("2026-03-29T03:10");
  expect(parse("Erinnere mich alle 3 Stunden").schedule).toMatchObject({
    repeat: "hourly",
    interval: 3,
    start: "2026-03-23T10:10",
  });
  expect(parse("Remind me every 15 minutes").schedule).toMatchObject({
    repeat: "minutes",
    interval: 15,
    start: "2026-03-23T07:25",
  });
});

it.each([
  ["morgen Abend um halb acht", "2026-03-24T19:30"],
  ["morgen Abend um viertel vor acht", "2026-03-24T19:45"],
  ["morgen um Viertel nach vier nachmittags", "2026-03-24T16:15"],
  ["übermorgen früh um halb neun Uhr", "2026-03-25T08:30"],
  ["morgen um achtzehn Uhr dreißig", "2026-03-24T18:30"],
  ["morgen um achtzehn Uhr dreißig und melde dich", "2026-03-24T18:30"],
  ["morgen um acht Uhr null fünf", "2026-03-24T08:05"],
  ["morgen um acht Uhr fünfzehn", "2026-03-24T08:15"],
  ["morgen um 8 Uhr 05", "2026-03-24T08:05"],
  ["heute um drei am Nachmittag", "2026-03-23T15:00"],
  ["Freitagabend um sieben", "2026-03-27T19:00"],
  ["am Montag um einundzwanzig Uhr", "2026-03-23T21:00"],
  ["um acht Uhr an den Abend mit Freunden", "2026-03-23T08:00"],
  ["in anderthalb Stunden", "2026-03-23T08:40"],
  ["in einer Dreiviertelstunde", "2026-03-23T07:55"],
  ["in einer Stunde und zwanzig Minuten", "2026-03-23T08:30"],
  ["in zwei Stunden 15 Minuten", "2026-03-23T09:25"],
  ["in 1,5 Stunden", "2026-03-23T08:40"],
  ["in fünfundvierzig Minuten", "2026-03-23T07:55"],
  ["in einem Tag um acht Uhr", "2026-03-24T08:00"],
  ["in einem Monat um 8 Uhr", "2026-04-23T08:00"],
  ["in drei Monaten um 8 Uhr", "2026-06-23T08:00"],
  ["in einem Jahr um 8 Uhr", "2027-03-23T08:00"],
  ["nächsten Montag um acht Uhr", "2026-03-30T08:00"],
  ["Montag um acht Uhr an die nächste Kontrolle", "2026-03-23T08:00"],
  ["morgen um fünf vor acht", "2026-03-24T07:55"],
  ["morgen um zehn nach halb sieben abends", "2026-03-24T18:40"],
  ["am Freitag um zehn nach neun", "2026-03-27T09:10"],
  ["tomorrow evening at half past six", "2026-03-24T18:30"],
  ["in an hour and a half", "2026-03-23T08:40"],
  ["in two hours and fifteen minutes", "2026-03-23T09:25"],
])("interprets an everyday spoken time %s", (phrase, start) => {
  const task = parse("Erinnere mich " + phrase + " an die Kontrolle");
  expect(task.invalid).toBe(false);
  expect(task.schedule.start).toBe(start);
});

it("resolves explicit local dates in the requested region and preserves account settings", () => {
  const now = new Date("2031-03-27T23:30:00Z");
  const ny = parseTask(
    "Erinnere mich morgen Abend um halb acht New Yorker Zeit an die Kontrolle",
    berlin,
    now,
  );
  expect(ny).toMatchObject({
    title: "die Kontrolle",
    explicitZone: true,
    invalid: false,
    schedule: { start: "2031-03-28T19:30", zone: "America/New_York" },
  });
  const de = parseTask(
    "Remind me tomorrow at 9 am Berlin time to review",
    "America/New_York",
    now,
  );
  expect(de).toMatchObject({
    explicitZone: true,
    invalid: false,
    schedule: { start: "2031-03-29T09:00", zone: berlin },
  });
  expect(
    parseTask("Morgen um acht Uhr UTC", berlin, now).schedule,
  ).toMatchObject({ zone: "UTC", start: "2031-03-28T08:00" });
  expect(parse("Morgen um 08:15 Zeitzone Europe/London").schedule.zone).toBe(
    "Europe/London",
  );
  expect(parse("Morgen um 8 Uhr Ortszeit in Wien").schedule.zone).toBe(
    "Europe/Vienna",
  );
  expect(parse("Morgen um 8 Uhr Zürcher Zeit").schedule.zone).toBe(
    "Europe/Zurich",
  );
  expect(parse("Morgen um 8 Uhr an den Flug nach London").schedule.zone).toBe(
    berlin,
  );
  expect(parseTask("Morgen um acht Uhr", "Invalid/Region", now)).toMatchObject({
    invalid: true,
    uncertainZone: true,
    schedule: { zone: "", start: "" },
  });
  for (const word of [
    "Zeitzone Atlantis",
    "Berliner Zeit und New Yorker Zeit",
    "EST",
    "CET",
    "UTC+2",
    "Zeitzone Europe/Missing",
  ]) {
    expect(parse("Morgen um 8 Uhr " + word), word).toMatchObject({
      uncertainZone: true,
      invalid: true,
      schedule: { start: "", zone: "" },
    });
  }
});

it("does not invent a time for contradictory, malformed or regional clock expressions", () => {
  for (const [phrase, stamp] of [
    ["in einem Monat um 08:15", "2027-01-31T12:00:00Z"],
    ["in einem Jahr um 8 Uhr", "2028-02-29T12:00:00Z"],
  ]) {
    expect(parseTask(phrase, berlin, new Date(stamp))).toMatchObject({
      invalid: true,
      schedule: { start: "" },
    });
  }
  for (const phrase of [
    "morgen früh um acht abends",
    "morgen abends um 14 Uhr",
    "morgen um acht oder neun",
    "morgen um 8 oder 10",
    "um 8 Uhr oder um 9 Uhr",
    "um drei Viertel acht Uhr",
    "um 8:7",
    "in 10 Minuten oder in 20 Minuten",
    "in einer Stunde um 9 Uhr",
    "um 8:77 Uhr",
  ]) {
    const task = parse("Erinnere mich " + phrase + " an die Kontrolle");
    expect(task.invalid, phrase).toBe(true);
    expect(task.schedule.start, phrase).toBe("");
  }
});

it("keeps memory, questions and instructions separate from explicit task requests", () => {
  for (const text of [
    "Könntest du bitte mich morgen um neun an den Termin erinnern?",
    "Kannst du mir bitte eine Erinnerung für morgen um 9 erstellen?",
    "Erinnere mich bitte morgen Abend um sieben daran, die Rechnung zu prüfen",
    "Stell mir bitte eine Erinnerung für nächsten Montag um 8 Uhr",
    "Prüfe die Datei jeden Freitag um 17 Uhr und melde dich nur wenn sie sich geändert hat",
    "Bitte, prüfe für mich alle fünfzehn Minuten die Datei",
    "Could you please remind me tomorrow at 3 pm to call?",
    "Set a reminder for tomorrow at eight",
  ])
    expect(isTaskRequest(text), text).toBe(true);
  for (const text of [
    "Merk dir, dass ich montags frei habe",
    "Erinnerst du dich an Freitag?",
    "Kannst du dich erinnern, was wir vorhin besprochen haben?",
    "Kannst du mich verstehen?",
    "Prüfe jede der 5 Tabellen",
    "Prüfe ob die Aufgabe täglich läuft",
    "Check if the report is ready every Thursday",
    "Schreibe einen Text über Erinnerungen",
    "Remember my preferences",
  ])
    expect(isTaskRequest(text), text).toBe(false);
  expect(
    parse("Erinnere mich bitte morgen um neun daran, die Rechnung zu prüfen")
      .title,
  ).toBe("die Rechnung zu prüfen");
  expect(
    parse(
      "Prüfe die Datei jeden Freitag um achtzehn Uhr und melde dich nur wenn sie sich geändert hat",
    ).schedule,
  ).toMatchObject({
    repeat: "weekly",
    changesOnly: true,
    weekdays: [4],
    start: "2026-03-27T18:00",
  });
  expect(
    parse("Erinnere mich jeden Abend um sieben an die Kontrolle").schedule,
  ).toMatchObject({ repeat: "daily", start: "2026-03-23T19:00" });
});

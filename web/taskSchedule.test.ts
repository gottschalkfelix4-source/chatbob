import { it, expect } from "vitest";
import {
  displayWeekdays,
  parseTask,
  wallTime,
  isTaskRequest,
} from "./taskSchedule";

const berlin = "Europe/Berlin";
const monday = new Date("2026-03-23T06:10:00Z");
const parse = (text: string) => parseTask(text, berlin, monday);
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

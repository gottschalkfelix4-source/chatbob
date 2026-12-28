import { it, expect } from "vitest";
import { displayWeekdays, parseTask, wallTime } from "./taskSchedule";

const berlin = "Europe/Berlin";
const monday = new Date("2026-03-23T06:10:00Z");
const parse = (text: string) => parseTask(text, berlin, monday);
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

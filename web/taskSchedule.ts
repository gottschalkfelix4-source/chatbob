export const zone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin";

// Schedule indices always follow the API (Monday = 0, Sunday = 6).
// Apply the account's preference only when listing them on the screen.
export function displayWeekdays(
  startOfWeek?: string,
  selected?: readonly number[],
) {
  const order =
    startOfWeek === "sunday" ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  return selected ? order.filter((day) => selected.includes(day)) : order;
}

export function wallTime(d: Date, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("sv-SE", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: tz,
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return (
    parts.year +
    "-" +
    parts.month +
    "-" +
    parts.day +
    "T" +
    parts.hour +
    ":" +
    parts.minute
  );
}

export function parseTask(raw: string, tz: string, now = new Date()) {
  const s = raw.toLowerCase(),
    dateText = wallTime(now, tz);
  const local = new Date(dateText + "Z"),
    d = new Date(local);
  const dayNames = [
    "montag|monday",
    "dienstag|tuesday",
    "mittwoch|wednesday",
    "donnerstag|thursday",
    "freitag|friday",
    "samstag|saturday",
    "sonntag|sunday",
  ];
  const weekdays = dayNames.flatMap((entry, i) =>
    new RegExp("\\b(?:" + entry + ")s?\\b", "i").test(s) ? [i] : [],
  );
  const workdays = /werktag|werktäglich|working days?|weekdays?/i.test(raw);
  const time =
    s.match(/\b(?:um|at)\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*(am|pm)\b)?/) ||
    s.match(/(\d{1,2})(?::(\d{2}))?\s*uhr/);
  const relative = s.match(
    /\bin\s+(\d+)\s+(minuten?|minutes?|min|stunden?|hours?)\b/,
  );
  const absolute = s.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  const interval = s.match(
    /\b(?:alle|every)\s+(\d+)\s+(minuten?|minutes?|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?)\b/,
  );
  const event =
    /bei (?:einer )?(?:neuen |neuer )?dateiversion|sobald.*datei|on file change|when.*file changes/.test(
      s,
    );
  let repeat =
    workdays ||
    (weekdays.length &&
      /jeden|jede |every|wöchentlich|weekly|tags\b|wochs\b/.test(s))
      ? "weekly"
      : /täglich|daily|jeden tag|every day/.test(s)
        ? "daily"
        : /monatlich|monthly|jeden monat/.test(s)
          ? "monthly"
          : /stündlich|hourly/.test(s)
            ? "hourly"
            : "once";
  if (interval) {
    const u = interval[2];
    repeat = /min/.test(u)
      ? "minutes"
      : /stund|hour/.test(u)
        ? "hourly"
        : /woch|week/.test(u)
          ? "weekly"
          : /monat|month/.test(u)
            ? "monthly"
            : "daily";
  }
  if (event) repeat = "event";
  const tomorrow = /\b(?:morgen|tomorrow)\b/.test(s);
  let invalid =
    !!(relative && (time || absolute || tomorrow || weekdays.length)) ||
    (!workdays && weekdays.length > 1 && repeat !== "weekly");
  if ([...s.matchAll(/\b(?:um|at)\s+\d{1,2}/g)].length > 1) invalid = true;
  if (absolute) {
    d.setUTCFullYear(
      Number(absolute[3]),
      Number(absolute[2]) - 1,
      Number(absolute[1]),
    );
    invalid =
      invalid ||
      d.getUTCDate() !== Number(absolute[1]) ||
      d.getUTCMonth() !== Number(absolute[2]) - 1;
  } else if (tomorrow) d.setUTCDate(d.getUTCDate() + 1);
  if (
    tomorrow &&
    weekdays.length &&
    !weekdays.includes((d.getUTCDay() + 6) % 7)
  )
    invalid = true;
  if (tomorrow && absolute && d.getTime() !== local.getTime() + 86400000)
    invalid = true;
  if (time) {
    let hour = Number(time[1]);
    const minute = Number(time[2] || 0);
    if (time[3]) {
      invalid = invalid || hour < 1 || hour > 12;
      hour = (hour % 12) + (time[3] === "pm" ? 12 : 0);
    }
    invalid = invalid || hour > 23 || minute > 59;
    d.setUTCHours(hour, minute);
  } else if (!absolute && repeat !== "event") {
    const step =
      interval && ["minutes", "hourly"].includes(repeat)
        ? Number(interval[1])
        : null;
    if (step != null && (!Number.isInteger(step) || step < 1 || step > 5000))
      invalid = true;
    else
      d.setUTCMinutes(
        d.getUTCMinutes() + (step ? step * (repeat === "hourly" ? 60 : 1) : 60),
      );
  }
  if (weekdays.length && !absolute) {
    const next = weekdays.map((n) => {
      const delta = (n + 1 - d.getUTCDay() + 7) % 7;
      return !delta && d <= local ? 7 : delta;
    });
    d.setUTCDate(d.getUTCDate() + Math.min(...next));
  }
  if (
    weekdays.length &&
    absolute &&
    !weekdays.includes((d.getUTCDay() + 6) % 7)
  )
    invalid = true;
  let start = d.toISOString().slice(0, 16);
  if (relative) {
    const mins =
      Number(relative[1]) * (/stund|hour/.test(relative[2]) ? 60 : 1);
    if (mins < 1 || mins > 525600) invalid = true;
    else start = wallTime(new Date(now.getTime() + mins * 60000), tz);
  }
  const title = raw
    .replace(/^(erinnere? mich|remind me)\s+/i, "")
    .replace(/^.*?\s+(?:an |to )/i, "");
  return {
    title,
    workdays,
    invalid,
    schedule: {
      start: invalid ? "" : start,
      zone: tz,
      repeat,
      interval: interval ? Number(interval[1]) : 1,
      weekdays: repeat === "weekly" ? weekdays : [],
      fold: "ask",
      gap: "ask",
      missed: "once",
      exceptDates: [],
      channel: "internal",
      destination: null,
      changesOnly: repeat !== "event" && /nur bei änder|only.*chang/.test(s),
    },
  };
}

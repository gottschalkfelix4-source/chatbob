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

// Called before model selection. Never turn a memory statement or an
// immediate request to check a source into a scheduled job.
const reminder =
  /^(?:bitte\s+)?(?:erinnere?\s+mich|remind\s+me|(?:kannst|könntest)\s+du\s+mich(?:\s+bitte)?(?:\s+erinnern)?|(?:lege?|erstelle?|stelle?|richte?)\s+(?:mir\s+)?(?:bitte\s+)?(?:eine\s+)?(?:erinnerung|aufgabe))\b/i;
export function isTaskRequest(text: string) {
  const s = text.trim();
  if (/^(?:bitte\s+)?(?:kannst|könntest)\s+du\s+mich\b/i.test(s))
    return /\berinnern\b/i.test(s);
  if (reminder.test(s)) return true;
  const check = normalize(s).match(
    /^(?:bitte )?(?:prüfe?|kontrolliere?|überwache?|check) (?:bitte )?(.+)/,
  );
  if (!check) return false;
  const rest = check[1];
  return (
    /^(?:regelmäßig|täglich|wöchentlich|monatlich|stündlich|werktags|daily|weekly|monthly|hourly)\b/.test(
      rest,
    ) ||
    /^(?:alle|every) \d+ (?:minuten?|minutes?|min|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?)\b/.test(
      rest,
    ) ||
    days.some((day) =>
      new RegExp(
        "^(?:(?:jede[nms]?|every) " + day + "s?|" + day + "s)\\b",
      ).test(rest),
    )
  );
}

const days = [
  "montag",
  "dienstag",
  "mittwoch",
  "donnerstag",
  "freitag",
  "samstag",
  "sonntag",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const dayPattern = new RegExp("\\b(" + days.join("|") + ")(s?)\\b", "g");
const monthNames =
  "januar februar märz april mai juni juli august september oktober november dezember".split(
    " ",
  );
const datePattern = new RegExp(
  "(?<![\\p{L}\\d])(?:(\\d{4})-(\\d{1,2})-(\\d{1,2})|(\\d{1,2})\\.\\s*(\\d{1,2}|" +
    monthNames.join("|") +
    ")(?:\\.?\\s*(\\d{4}))?\\.?|(heute|morgen|übermorgen|today|tomorrow))(?![\\p{L}\\d])",
  "gu",
);
const numbers: Record<string, number> = {
  ein: 1,
  eine: 1,
  einer: 1,
  einem: 1,
  zwei: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  zwölf: 12,
  fünfzehn: 15,
  zwanzig: 20,
  dreißig: 30,
};
function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\b(?:einer |eine )?halbe[nr]? stunde\b/g, "30 minuten")
    .replace(/\b(?:einer |eine )?viertelstunde\b/g, "15 minuten")
    .replace(/\bjeden zweiten ([a-z]+)\b/g, (whole, word) =>
      days.includes(word) ? "alle 2 wochen " + word : whole,
    )
    .replace(/\bum (\d{1,2}) am (?=[a-zäöü])/g, "um $1 Uhr am ")
    .replace(/(?<=\b(?:alle|in|um|halb|nach|vor) )[a-zäöüß]+\b/g, (n) =>
      Object.hasOwn(numbers, n) ? String(numbers[n]) : n,
    )
    .replace(
      /\b(?:um )?halb (\d{1,2})\b/g,
      (_, hour) => "um " + (Number(hour) - 1) + ":30",
    )
    .replace(
      /\b(?:um )?viertel (nach|vor) (\d{1,2})\b/g,
      (_, dir, hour) =>
        "um " + (dir === "nach" ? hour + ":15" : Number(hour) - 1 + ":45"),
    )
    .replace(
      /\bjede[nr]? zweite[nr]? (tag|woche|monat|stunde|minute)\b/g,
      "alle 2 $1",
    )
    .replace(/\b(?:jeden tag|every day)\b/g, "täglich")
    .replace(/\b(?:jede woche|every week)\b/g, "wöchentlich")
    .replace(/\b(?:jeden monat|every month)\b/g, "monatlich")
    .replace(/\b(?:jede stunde|every hour)\b/g, "stündlich");
}

function calendar(s: string, local: Date) {
  let start: Date | undefined,
    end: Date | undefined,
    invalid = false,
    boundary = false;
  const excluded = new Set<string>();
  let last = 0,
    except = false;
  // A list after "außer" belongs to the exceptions, never to the start.
  const rest = s.replace(
    datePattern,
    (whole, year, month, day, d, m, y, relative, index) => {
      const prefix = s.slice(last, index);
      last = index + whole.length;
      const until = /\b(?:bis|until)(?: einschließlich)?(?: zum)?\s*$/.test(
        prefix,
      );
      except =
        /(?:außer|ausgenommen|außer am|ausgenommen am|nicht am|except)\s*$/.test(
          prefix,
        ) ||
        (except && /^(?:[,;\s]|und|and|am)*$/.test(prefix));
      const anchor = (until || except) && start ? start : local;
      const date = new Date(local);
      if (relative) {
        date.setUTCDate(
          date.getUTCDate() +
            (/morgen|tomorrow/.test(relative)
              ? relative === "übermorgen"
                ? 2
                : 1
              : 0),
        );
      } else {
        const dom = Number(d || day),
          mon = Number(m || month) || monthNames.indexOf(m) + 1;
        date.setUTCFullYear(
          Number(y || year || anchor.getUTCFullYear()),
          mon - 1,
          dom,
        );
        if (
          !year &&
          !y &&
          date.toISOString().slice(0, 10) < anchor.toISOString().slice(0, 10)
        )
          date.setUTCFullYear(date.getUTCFullYear() + 1);
        if (
          date.getUTCDate() !== dom ||
          date.getUTCMonth() !== mon - 1 ||
          date.getUTCFullYear() < 2000 ||
          date.getUTCFullYear() > 2200
        )
          invalid = true;
      }
      if (until) {
        if (end) invalid = true;
        end = date;
        end.setUTCHours(23, 59);
      } else if (except) excluded.add(date.toISOString().slice(0, 10));
      else {
        if (start && start.getTime() !== date.getTime()) invalid = true;
        start = date;
        boundary = /\b(?:ab|vom|von|from)\s*$/.test(prefix);
      }
      return " @ ";
    },
  );
  return {
    start,
    end,
    exceptDates: [...excluded].sort(),
    rest,
    boundary,
    invalid,
  };
}

function weekdaysIn(text: string) {
  const set = new Set<number>();
  const entries = [...text.matchAll(dayPattern)];
  let plural = false,
    range = false;
  for (const [i, m] of entries.entries()) {
    const n = days.indexOf(m[1]) % 7;
    set.add(n);
    if (m[2]) plural = true;
    const prev = entries[i - 1];
    if (
      prev &&
      /^\s*(?:bis|to|through|[-–])\s*$/.test(
        text.slice(prev.index! + prev[0].length, m.index),
      )
    ) {
      range = true;
      for (let j = days.indexOf(prev[1]) % 7; j !== n; j = (j + 1) % 7)
        set.add(j);
    }
  }
  if (/\b(?:am wochenende|wochenends|weekends)\b/.test(text)) {
    set.add(5);
    set.add(6);
    plural = true;
  }
  return { days: [...set].sort(), plural, range };
}

export function parseTask(raw: string, tz: string, now = new Date()) {
  const local = new Date(wallTime(now, tz) + "Z");
  const normalized = normalize(raw);
  const times = [
    ...normalized.matchAll(
      /\b(?:(?:um|at)\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*(am|pm)\b(?!\s+\d+\.))?|(\d{1,2})(?::(\d{2}))?\s*uhr\b|(\d{1,2}):(\d{2})\b)(?!\d)/g,
    ),
  ];
  const time = times[0];
  const s = time
    ? normalized.slice(0, time.index) +
      " # " +
      normalized.slice(time.index! + time[0].length)
    : normalized;
  const dates = calendar(s, local);
  const [main, ...exceptions] = dates.rest.split(
    /\b(?:außer|ausgenommen|nicht am|except)\s+/,
  );
  const wanted = weekdaysIn(main),
    skip = weekdaysIn(exceptions.join(" "));
  const workdays = /werktag|werktäglich|working days?|weekdays?/i.test(s);
  const relative = s.match(
    /\bin\s+(\d+)\s+(minuten?|minutes?|min|stunden?|hours?|tagen?|days?|wochen?|weeks?)\b/,
  );
  const intervals = [
    ...s.matchAll(
      /\b(?:alle|every)\s+(\d+)\s+(minuten?|minutes?|min|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?)\b/g,
    ),
  ];
  const interval = intervals[0],
    step = interval ? Number(interval[1]) : 1;
  const event =
    /bei (?:einer )?(?:neuen |neuer )?dateiversion|sobald.*datei|on file change|when.*file changes/.test(
      s,
    );
  const monthEnd =
    /\b(?:monatsende|letzten tag (?:im monat|(?:des|jedes|jeden) monats)|last day of (?:the |each )?month)\b/.test(
      s,
    );
  const monthStart =
    /\b(?:monatsanfang|ersten tag (?:im monat|(?:des|jedes|jeden) monats))\b/.test(
      s,
    );
  const monthly =
    monthStart ||
    monthEnd ||
    /\b(?:monatlich|monthly|(?:des|jedes) monats|im monat)\b/.test(s);
  const day = dates.rest.match(
    /\b(?:am|zum|jeden|monatlich)\s+(\d{1,2})\.(?!\d)/,
  );
  const monthDay = monthEnd ? -1 : monthStart ? 1 : day ? Number(day[1]) : null;
  const weekly =
    workdays ||
    wanted.plural ||
    wanted.range ||
    /\b(?:wöchentlich|weekly)\b/.test(s) ||
    (wanted.days.length > 0 && /\b(?:jede[nrms]?|every|immer)\b/.test(main));
  const daily = /\b(?:täglich|daily)\b/.test(s);
  const hourly = /\b(?:stündlich|hourly)\b/.test(s);
  let repeat = event
    ? "event"
    : monthly
      ? "monthly"
      : weekly
        ? "weekly"
        : daily
          ? "daily"
          : hourly
            ? "hourly"
            : "once";
  let invalid =
    dates.invalid ||
    times.length > 1 ||
    (monthStart && monthEnd) ||
    (day !== null && (monthStart || monthEnd)) ||
    /\b(?:letzten monat|nächste woche|nächsten monat|nächstes jahr)\b/.test(
      s,
    ) ||
    intervals.length > 1 ||
    step < 1 ||
    step > 5000 ||
    [event, monthly, weekly, daily, hourly].filter(Boolean).length > 1 ||
    (monthDay !== null && (monthDay === 0 || monthDay > 31)) ||
    (exceptions.length > 0 && !dates.exceptDates.length && !skip.days.length) ||
    /\b(?:feiertage[n]?|ferien|oder|or)\b/.test(exceptions.join(" ")) ||
    (/\b(?:oder|or)\b/.test(main) && wanted.days.length > 1) ||
    (/\b(?:alle|every)\s+\d+\b/.test(s) && !interval);
  if (interval) {
    const u = interval[2];
    const frequency = /min/.test(u)
      ? "minutes"
      : /stund|hour/.test(u)
        ? "hourly"
        : /woch|week/.test(u)
          ? "weekly"
          : /monat|month/.test(u)
            ? "monthly"
            : "daily";
    if (repeat !== "once" && repeat !== frequency) invalid = true;
    repeat = frequency;
  }
  if (monthDay !== null && repeat !== "monthly") {
    if (/\bjeden\s+\d+\./.test(s)) repeat = "monthly";
    else invalid = true;
  }
  if (repeat === "monthly" && wanted.days.length) invalid = true;
  let weekdays = wanted.days;
  if (skip.days.length) {
    if (repeat === "daily" && step === 1) {
      repeat = "weekly";
      weekdays = [0, 1, 2, 3, 4, 5, 6];
    }
    if (repeat !== "weekly" || workdays) invalid = true;
    weekdays = weekdays.filter((n) => !skip.days.includes(n));
    if (!weekdays.length) invalid = true;
  }
  if (weekdays.length > 1 && repeat !== "weekly") invalid = true;
  if (workdays && weekdays.length) invalid = true;
  const d = new Date(dates.start || local);
  const elapsed = relative && /min|stund|hour/.test(relative[2]);
  if (relative) {
    const delta = Number(relative[1]);
    if (
      dates.start ||
      repeat !== "once" ||
      weekdays.length ||
      delta < 1 ||
      delta > 525600
    )
      invalid = true;
    else if (elapsed) {
      if (time) invalid = true;
    } else {
      const count = delta * (/woch|week/.test(relative[2]) ? 7 : 1);
      if (count > 36500) invalid = true;
      else d.setUTCDate(d.getUTCDate() + count);
    }
  }
  if (time) {
    let hour = Number(time[1] || time[4] || time[6]);
    const minute = Number(time[2] || time[5] || time[7] || 0);
    if (time[3]) {
      if (hour < 1 || hour > 12) invalid = true;
      hour = (hour % 12) + (time[3] === "pm" ? 12 : 0);
    }
    if (hour > 23 || minute > 59) invalid = true;
    else d.setUTCHours(hour, minute);
  } else if (!dates.start && !event && !relative) {
    const add =
      repeat === "minutes" ? step : repeat === "hourly" ? 60 * step : 60;
    if (add <= 300000) d.setUTCMinutes(d.getUTCMinutes() + add);
  }
  const weekday = (d.getUTCDay() + 6) % 7;
  if (weekdays.length) {
    if (dates.start && !dates.boundary && !weekdays.includes(weekday))
      invalid = true;
    if (!dates.start) {
      const offset = weekdays.map((n) => {
        const delta = (n - weekday + 7) % 7;
        return !delta && d <= local ? 7 : delta;
      });
      d.setUTCDate(d.getUTCDate() + Math.min(...offset));
    }
  }
  // An unqualified clock time denotes the next occurrence. An explicit
  // "today" in the past needs clarification instead of silently shifting.
  if (!dates.start && !relative && !weekdays.length && time && d <= local)
    d.setUTCDate(d.getUTCDate() + 1);
  if (repeat === "once" && dates.start && d <= local && (!time || d < local))
    invalid = true;
  if (!time && !relative && !event && !interval && !hourly && raw.trim())
    invalid = true;

  if (dates.end && dates.end < d) invalid = true;
  if (/(?:regelmäßig|regelmaessig)/.test(s) && repeat === "once")
    invalid = true;
  let start = d.toISOString().slice(0, 16);
  if (relative && elapsed) {
    const mins =
      Number(relative[1]) * (/stund|hour/.test(relative[2]) ? 60 : 1);
    if (mins > 525600) invalid = true;
    else start = wallTime(new Date(now.getTime() + mins * 60000), tz);
  }
  const title = raw
    .trim()
    .replace(reminder, "")
    .trim()
    .replace(/^.*?\b(?:an|to)\s+/i, "")
    .replace(/\s+erinnern\??$/i, "")
    .trim();
  return {
    title,
    workdays,
    invalid,
    schedule: {
      start: invalid ? "" : start,
      zone: tz,
      repeat,
      interval: step >= 1 && step <= 5000 ? step : 1,
      weekdays: repeat === "weekly" ? weekdays : [],
      monthDay:
        repeat === "monthly" && monthDay && monthDay <= 31 ? monthDay : null,
      until: dates.end?.toISOString().slice(0, 16) ?? null,
      fold: "ask",
      gap: "ask",
      missed: "once",
      exceptDates: dates.exceptDates,
      channel: "internal",
      destination: null,
      changesOnly: repeat !== "event" && /nur bei änder|only.*chang/.test(s),
    },
  };
}

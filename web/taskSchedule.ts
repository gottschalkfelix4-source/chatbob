import { clockHour, spokenNumbers, taskZone } from "./taskSpeech";
import { taskChange, watchIntent, withoutSourceName } from "./taskIntent";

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

// Use a local calendar date rather than adding 24 hours to an instant, which
// would move the requested wall time at DST transitions.
export function nextWorkdayStart(
  now: Date,
  tz: string,
  clock: string,
  length: 5 | 6 = 5,
  except: string[] = [],
) {
  const date = new Date(wallTime(now, tz).slice(0, 10) + "T00:00:00Z");
  const excluded = new Set(except);
  for (let i = 0; i < 366; i++) {
    date.setUTCDate(date.getUTCDate() + 1);
    const iso = date.toISOString().slice(0, 10);
    if ((date.getUTCDay() + 6) % 7 < length && !excluded.has(iso))
      return iso + "T" + clock;
  }
  return "";
}

// Called before model selection. Never turn a memory statement or an
// immediate request to check a source into a scheduled job.
const reminder =
  /^(?:(?:bitte|please)[,\s]+)?(?:erinnere?\s+mich(?:\s+bitte)?|(?:kannst|könntest|würdest)\s+du\s+(?:bitte\s+)?mich(?:\s+bitte)?(?:\s+daran)?(?:\s+erinnern)?|(?:(?:could|can|would)\s+you\s+(?:please\s+)?)?remind\s+me|(?:(?:lege?|erstelle?|stelle?|richte?|setze?|plane?)\s+|(?:kannst|könntest|würdest)\s+du\s+)(?:bitte\s+)?(?:mir\s+)?(?:bitte\s+)?(?:eine\s+)?(?:erinnerung|aufgabe)|(?:set|create|schedule)\s+(?:me\s+)?(?:a\s+)?reminder|erinnerung\s+für)\b/iu;

export function isTaskRequest(text: string) {
  const s = text.trim().normalize("NFKC").replace(/\s+/g, " ");
  if (taskChange(s) || watchIntent(s).request) return true;
  if (
    /^(?:bitte[, ]+)?(?:kannst|könntest|würdest) du (?:bitte )?mich\b/iu.test(s)
  )
    return /\berinnern\b/iu.test(s);
  if (reminder.test(s)) return true;
  const check = s.match(
    /^(?:(?:bitte|please)[, ]+)?(?:prüfe?|kontrolliere?|überwache?|check|monitor) (.+)/iu,
  );
  if (!check) return false;
  // A question about a recurring event is not itself a recurring check.
  const rest = normalize(
    withoutSourceName(check[1]).split(
      /\b(?:ob|warum|wie|wann|wo|whether|when|if|how)\b/iu,
      1,
    )[0],
  );
  return (
    /\b(?:regelmäßig|täglich|wöchentlich|monatlich|stündlich|werktags|daily|weekly|monthly|hourly)\b/.test(
      rest,
    ) ||
    /\b(?:alle|every) \d+ (?:minuten?|minutes?|min|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?)\b/.test(
      rest,
    ) ||
    days.some((day) =>
      new RegExp(
        "\\b(?:(?:jede[nms]?|every) " + day + "s?|" + day + "s)\\b",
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
const nextDayPattern = new RegExp(
  "\\b(?:nächste[nrm]?|next) (" + days.join("|") + ")\\b",
);
const monthNames =
  "januar februar märz april mai juni juli august september oktober november dezember".split(
    " ",
  );
const dayName =
  "(?:heute|morgen|übermorgen|(?:(?:am|nächsten|jeden) )?(?:" +
  days.join("|") +
  ")s?)";
const timedTitle = new RegExp("^(.+?)\\s+" + dayName + "\\s+(um .+)$", "iu");
const moveDate = new RegExp(
  "^(?:(?:am|den) )?(?:" +
    dayName +
    "|nächsten (?:werk|arbeits)tag|\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}\\.\\s*(?:\\d{1,2}|" +
    monthNames.join("|") +
    ")(?:\\.?\\s*\\d{4})?)$",
  "u",
);
const datePattern = new RegExp(
  "(?<![\\p{L}\\d])(?:(\\d{4})-(\\d{1,2})-(\\d{1,2})|(\\d{1,2})\\.\\s*(\\d{1,2}|" +
    monthNames.join("|") +
    ")(?:\\.?\\s*(\\d{4}))?\\.?|(heute|morgen|übermorgen|today|tomorrow))(?![\\p{L}\\d])",
  "gu",
);
function normalize(s: string) {
  return spokenNumbers(
    s
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/\bgegen\s+/g, "um "),
  )
    .replace(
      /\b(?:jeden|every) (morgen|abend|morning|evening)\b/g,
      (_, period) => "täglich " + (period === "morgen" ? "morgens" : period),
    )
    .replace(/\bheute morgen\b/g, "heute morgens")
    .replace(/\bam morgen\b/g, "morgens")
    .replace(
      /\b(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)(morgen|abend|nachmittag|vormittag|mittag)\b/g,
      (_, day, part) => day + " " + part + "s",
    )
    .replace(/\bjeden zweiten ([a-z]+)\b/g, (whole, word) =>
      days.includes(word) ? "alle 2 wochen " + word : whole,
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

export function parseTask(raw: string, preferred: string, now = new Date()) {
  const watch = watchIntent(raw);
  const speech = watch.request ? withoutSourceName(raw) : raw;
  const source = taskZone(speech, preferred);
  const tz = source.zone || "UTC";
  const local = new Date(wallTime(now, tz) + "Z");
  const normalized = normalize(source.speech);
  const times = [
    ...normalized.matchAll(
      /\b(?:(?:um|at)\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*(am|pm)\b(?!\s+\d+\.))?|(\d{1,2})(?:[:.](\d{2}))?\s*uhr\b|(\d{1,2}):(\d{2})\b)(?!\d|[.:]\d)/g,
    ),
  ];
  const suggestWatch =
    watch.request &&
    !watch.event &&
    !times.length &&
    !/\bin \d+ (?:minuten?|minutes?|min|stunden?|hours?)\b/iu.test(
      normalized,
    ) &&
    !/\b(?:halb|gegen|um|uhr|vormittags?|nachmittags?|abends?|nachts?|stündlich|hourly|alle|every)\b/iu.test(
      normalized,
    );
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
  const nextWorkday =
    /\b(?:(?:nächste|naechste)[nrm]? (?:werktag|arbeitstag)|next (?:business day|working day|weekday))\b/i.test(
      s,
    );
  const workdays =
    !nextWorkday &&
    /werktag|werktäglich|arbeitstag|working days?|weekdays?/i.test(s);
  const durations = [
    ...s.matchAll(
      /\bin\s+(\d+)\s+(minuten?|minutes?|min|stunden?|hours?|tag(?:en?)?|days?|wochen?|weeks?|monat(?:en?)?|months?|jahr(?:en?)?|years?)\b/g,
    ),
  ];
  const relative = durations[0];
  const intervals = [
    ...s.matchAll(
      /\b(?:alle|every)\s+(\d+)\s+(minuten?|minutes?|min|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?)\b/g,
    ),
  ];
  const interval = intervals[0],
    step = interval ? Number(interval[1]) : 1;
  const event =
    watch.event ||
    (!watch.request &&
      /bei (?:einer )?(?:neuen |neuer )?dateiversion|sobald.*datei|on file change|when.*file changes/.test(
        s,
      ));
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
  let clockConflict =
    times.length > 1 ||
    /\b(?:drei)?viertel\b/.test(s) ||
    /#\s*(?:uhr )?(?:oder|und|or|and|bis|to|vor|nach)\s+(?:um |at )?(?:\d{1,2}|null|eins?|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)\b/.test(
      s,
    ) ||
    /\b(?:oder|or)\s+(?:um |at )?#/.test(s) ||
    /\b\d+\s+(?:oder|or)\s+/.test(s) ||
    (!!relative && /\b(?:oder|or)\b/.test(s)) ||
    durations.length > 1;
  let invalid =
    !source.zone ||
    clockConflict ||
    dates.invalid ||
    (nextWorkday &&
      (!!dates.start ||
        !!relative ||
        !!interval ||
        !!dates.end ||
        repeat !== "once" ||
        !!wanted.days.length ||
        /\b(?:werktags|werktäglich|jeden werktag|every weekday)\b/.test(s))) ||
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
    } else if (/monat|month|jahr|year/.test(relative[2])) {
      const months = delta * (/jahr|year/.test(relative[2]) ? 12 : 1);
      if (months > 1200) invalid = true;
      else {
        // Never roll a missing 31st or leap day into the following month.
        const day = d.getUTCDate();
        d.setUTCMonth(d.getUTCMonth() + months);
        if (d.getUTCDate() !== day || d.getUTCFullYear() > 2200) invalid = true;
      }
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
    hour = clockHour(
      hour,
      normalized.slice(0, time.index),
      normalized.slice(time.index! + time[0].length),
    );
    if (hour < 0 || hour > 23 || minute > 59) {
      invalid = true;
      clockConflict = true;
    } else d.setUTCHours(hour, minute);
  } else if (suggestWatch) {
    d.setUTCHours(9, 0);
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
      const strictlyLater = nextDayPattern.test(main);
      const offset = weekdays.map((n) => {
        const delta = (n - weekday + 7) % 7;
        return !delta && (d <= local || strictlyLater) ? 7 : delta;
      });
      d.setUTCDate(d.getUTCDate() + Math.min(...offset));
    }
  }
  // An unqualified clock time denotes the next occurrence. An explicit
  // "today" in the past needs clarification instead of silently shifting.
  if (
    !dates.start &&
    !relative &&
    !weekdays.length &&
    (time || suggestWatch) &&
    d <= local
  )
    d.setUTCDate(d.getUTCDate() + 1);
  if (repeat === "once" && dates.start && d <= local && (!time || d < local))
    invalid = true;
  if (
    !time &&
    !relative &&
    !event &&
    !interval &&
    !hourly &&
    !suggestWatch &&
    !nextWorkday &&
    raw.trim()
  )
    invalid = true;

  if (dates.end && dates.end < d) invalid = true;
  if (/(?:regelmäßig|regelmaessig)/.test(s) && repeat === "once")
    invalid = true;
  let start = d.toISOString().slice(0, 16);
  if (nextWorkday && !invalid)
    start = nextWorkdayStart(
      now,
      tz,
      time ? start.slice(11, 16) : "09:00",
      5,
      dates.exceptDates,
    );
  if (relative && elapsed) {
    const mins =
      Number(relative[1]) * (/stund|hour/.test(relative[2]) ? 60 : 1);
    if (mins > 525600) invalid = true;
    else start = wallTime(new Date(now.getTime() + mins * 60000), tz);
  }
  let title = raw
    .trim()
    .replace(reminder, "")
    .replace(/^\s*[,]?\s*(?:bitte )?/iu, "")
    .trim()
    .replace(/^.*?\b(?:an|to|daran,)\s+/i, "")
    .replace(/\s+erinnern\??$/i, "")
    .trim();
  // “Erinnere mich an den Bericht morgen um 8 Uhr” and the corresponding
  // time-first phrase should produce the same name for later voice commands.
  if (!invalid && reminder.test(raw) && !watch.request && time) {
    const tail = timedTitle.exec(title);
    if (
      tail &&
      /^um \d{1,2}(?::\d{2})?(?: uhr)?[.?!]?$/u.test(normalize(tail[2]))
    ) {
      title = tail[1].replace(/,$/u, "");
    }
  }
  return {
    title,
    workdays,
    nextWorkday,
    explicitZone: source.explicit,
    uncertainZone: !source.zone,
    clockConflict,
    suggestedTime: (nextWorkday || suggestWatch) && !time && !invalid,
    invalid,
    schedule: {
      start: invalid ? "" : start,
      zone: source.zone,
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
      changesOnly: repeat !== "event" && watch.changesOnly,
    },
  };
}

export function movedStart(
  when: string,
  tz: string,
  current: number,
  now = new Date(),
) {
  if (!when || !current) return "";
  const s = normalize(when)
    .trim()
    .replace(/[.?!]+$/, "");
  // “Um 20 Minuten” shifts the existing occurrence. “In 20 Minuten”
  // shifts relative to now. Only an explicit preview can apply either.
  const shift =
    /^um (\d+) (minuten?|stunden?|min)(?: (später|nach hinten|früher|nach vorn(?:e)?))?$/u.exec(
      s,
    );
  if (shift) {
    const mins = Number(shift[1]) * (shift[2].startsWith("stund") ? 60 : 1);
    if (mins < 1 || mins > 525600) return "";
    const direction = /^(?:früher|nach vorn)/u.test(shift[3]) ? -1 : 1;
    return wallTime(new Date(current + direction * mins * 60000), tz);
  }
  const clockOnly =
    /^(?:(?:um )?\d{1,2}(?::\d{2})?(?: uhr)?)(?: (?:morgens?|abends?|nachmittags?))?$/.test(
      s,
    );
  const dateOnly = moveDate.test(s);
  const raw = clockOnly
    ? wallTime(new Date(current), tz).slice(0, 10) +
      " " +
      (/^\d/.test(s) ? "um " : "") +
      s
    : dateOnly
      ? s + " um " + wallTime(new Date(current), tz).slice(11)
      : when;
  const plan = parseTask("Erinnere mich " + raw, tz, now);
  if (
    plan.invalid ||
    plan.schedule.repeat !== "once" ||
    plan.schedule.zone !== tz
  )
    return "";
  return plan.schedule.start;
}

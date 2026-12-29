// Parse only explicit time-zone requests. A destination like "Flug nach
// London" remains part of the reminder text and never changes the clock.
const cities: Record<string, string> = {
  berlin: "Europe/Berlin",
  berliner: "Europe/Berlin",
  deutsche: "Europe/Berlin",
  deutscher: "Europe/Berlin",
  wien: "Europe/Vienna",
  wiener: "Europe/Vienna",
  vienna: "Europe/Vienna",
  zürich: "Europe/Zurich",
  zürcher: "Europe/Zurich",
  züricher: "Europe/Zurich",
  zurich: "Europe/Zurich",
  london: "Europe/London",
  londoner: "Europe/London",
  paris: "Europe/Paris",
  pariser: "Europe/Paris",
  "new york": "America/New_York",
  "new yorker": "America/New_York",
  "los angeles": "America/Los_Angeles",
  chicago: "America/Chicago",
  tokio: "Asia/Tokyo",
  tokyo: "Asia/Tokyo",
  sydney: "Australia/Sydney",
  utc: "UTC",
  gmt: "UTC",
  weltzeit: "UTC",
};

function canonical(name: string) {
  try {
    if (name && !/^[+-]/.test(name)) {
      return new Intl.DateTimeFormat("en", { timeZone: name }).resolvedOptions()
        .timeZone;
    }
  } catch {
    /* The user can correct an unrecognized time zone in the form. */
  }
}

const citiesPattern = Object.keys(cities).join("|");
const namedZone = new RegExp(
  "\\b(?:(" +
    citiesPattern +
    ")[ -](?:ortszeit|zeit|(?:local )?time)|(?:zeitzone|time ?zone|ortszeit|(?:orts)?zeit in|(?:local )?time in) (?:in )?(" +
    citiesPattern +
    "))\\b",
  "giu",
);

export function taskZone(raw: string, preferred: string) {
  const found = new Set<string>();
  let invalid = false;
  const speech = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  const remaining = speech
    .replace(/\bNew-York/giu, "New York")
    .replace(
      /\b(?:zeitzone |time ?zone )?((?:africa|america|antarctica|arctic|asia|atlantic|australia|europe|indian|pacific|etc)\/[a-z_\d+-]+(?:\/[a-z_\d+-]+)?)\b/giu,
      (_, name) => {
        const match = canonical(name);
        if (match) found.add(match);
        else invalid = true;
        return " ";
      },
    )
    .replace(/\b(?:utc|gmt)\s*[+-]\s*\d+(?::\d+)?/giu, () => {
      invalid = true;
      return " ";
    })
    .replace(namedZone, (_, name, city) => {
      found.add(cities[(name || city).toLowerCase()]);
      return " ";
    })
    .replace(/\b(?:utc|gmt|weltzeit)\b/giu, () => {
      found.add("UTC");
      return " ";
    });
  if (
    found.size > 1 ||
    /\b(?:zeitzone|time ?zone|ortszeit|local time|[a-zäöüß]+er zeit|cet|cest|mez|mesz|est|edt|pst|pdt|cst|cdt|mst|mdt|ist time)\b/iu.test(
      remaining,
    )
  )
    invalid = true;
  const zone = [...found][0] ?? (canonical(preferred) ? preferred : undefined);
  return {
    zone: invalid ? "" : zone || "",
    explicit: found.size === 1 && !invalid,
    speech: remaining,
  };
}

const numbers: Record<string, number> = {
  null: 0,
  ein: 1,
  eine: 1,
  einer: 1,
  einem: 1,
  einen: 1,
  eins: 1,
  zwo: 2,
  zwölf: 12,
  dreizehn: 13,
  vierzehn: 14,
  fünfzehn: 15,
  sechzehn: 16,
  siebzehn: 17,
  achtzehn: 18,
  neunzehn: 19,
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
};
const units =
  "null ein zwei drei vier fünf sechs sieben acht neun zehn elf".split(" ");
units.forEach((value, i) => (numbers[value] = i));
for (const [tens, base] of [
  ["zwanzig", 20],
  ["dreißig", 30],
  ["dreissig", 30],
  ["vierzig", 40],
  ["fünfzig", 50],
] as const) {
  numbers[tens] = base;
  for (let i = 1; i <= 9; i++) numbers[units[i] + "und" + tens] = base + i;
}
const digits = (n: string) =>
  Object.hasOwn(numbers, n) ? String(numbers[n]) : n;

export function spokenNumbers(input: string) {
  return input
    .replace(/\b(?:einer |eine )?halbe[nr]? stunde\b/g, "30 minuten")
    .replace(/\b(?:einer |eine )?viertelstunde\b/g, "15 minuten")
    .replace(
      /\b(?:anderthalb|eineinhalb|ein und eine halbe) stunden?\b/g,
      "90 minuten",
    )
    .replace(/\b(?:eine[r]? )?dreiviertel ?stunde\b/g, "45 minuten")
    .replace(/\bhalf an hour\b/g, "30 minutes")
    .replace(/\ban hour and a half\b/g, "90 minutes")
    .replace(/\ban hour\b/g, "1 hour")
    .replace(/\b(\d{1,3})[.,](\d{1,2}) (?:stunden?|hours?)\b/g, (_, h, m) => {
      const total = Number(h) * 60 + Number(m.padEnd(2, "0")) * 0.6;
      return (Number.isInteger(total) ? total : 0) + " minuten";
    })
    .replace(
      /\b(?:at )?half past ([a-z]+|\d{1,2})\b/g,
      (_, word) => "at " + digits(word) + ":30",
    )
    .replace(/\b(?:at )?quarter (past|to) /g, (_, dir) =>
      dir === "past" ? "um viertel nach " : "um viertel vor ",
    )
    .replace(
      /(?<=\b(?:alle|in|um|halb|nach|vor|at|every) )[a-zäöüß]+/gu,
      digits,
    )
    .replace(
      /(?<!\p{L})[a-zäöüß]+(?= (?:uhr|minuten?|minutes?|stunden?|hours?|tag(?:en?)?|wochen?|monate?n?|jahr(?:en?)?|days?|weeks?|months?|years?|am|pm)\b)/gu,
      digits,
    )
    .replace(
      /\b(\d{1,2}) uhr (?:null )?([a-zäöüß]+|\d{1,2})(?=$|[.,?!]| (?:an|ans|daran|am|ab|bis|für|außer|ausgenommen|bei|wenn|zur|morgens|abends|nachmittags|bitte|erinnern|und|oder)\b)/g,
      (whole, h, m) => {
        const value = digits(m);
        if (/^ein(?:er?|em|en)?$/.test(m) || !/^\d{1,2}$/.test(value))
          return whole;
        return h + ":" + value.padStart(2, "0") + " uhr";
      },
    )
    .replace(
      /\bin (\d+) (?:stunden?|hours?) (?:(?:und|and) )?(\d+) (?:minuten?|minutes?)\b/g,
      (_, hour, minute) =>
        "in " + (Number(hour) * 60 + Number(minute)) + " minuten",
    )
    .replace(/\bum (\d{1,2}) am (?=[a-zäöü])/g, "um $1 uhr am ")
    .replace(
      /\bum (\d{1,2}) (?:minuten? )?(vor|nach) (halb )?(\d{1,2})\b/g,
      (_, delta, direction, half, hour) => {
        if (Number(delta) >= 30 || Number(hour) > 23) return "um 99:99";
        const time =
          (Number(hour) * 60 -
            (half ? 30 : 0) +
            (direction === "vor" ? -1 : 1) * Number(delta) +
            1440) %
          1440;
        return (
          "um " +
          Math.floor(time / 60) +
          ":" +
          String(time % 60).padStart(2, "0")
        );
      },
    );
}

// The period must be adjacent to the time. "An den Abend mit Freunden"
// in a title cannot turn an 08:00 reminder into an evening reminder.
const period =
  "(?:am |in der )?(?:morgens?|früh|vormittags?|mittags?|nachmittags?|abends?|nachts?|morning|noon|afternoon|evening|night)";
const prior = new RegExp("(?:^|\\s)(" + period + ")\\s*,?\\s*$", "iu");
const after = new RegExp("^\\s*(?:uhr\\s*)?(" + period + ")\\b", "iu");

export function clockHour(hour: number, before: string, afterClock: string) {
  const first = before.match(prior)?.[1];
  const last = afterClock.match(after)?.[1];
  const periods = [first, last].filter(
    (x): x is string => !!x && x !== "morgen",
  );
  const values = periods.map((p) => {
    if (/abend|evening/.test(p))
      return hour >= 5 && hour <= 11
        ? hour + 12
        : hour >= 17 && hour < 24
          ? hour
          : -1;
    if (/nachmittag|afternoon/.test(p))
      return hour >= 1 && hour <= 6
        ? hour + 12
        : hour >= 12 && hour <= 18
          ? hour
          : -1;
    if (/mittag|noon/.test(p))
      return hour <= 2 ? hour + 12 : hour >= 11 && hour <= 14 ? hour : -1;
    if (/nacht|night/.test(p))
      return hour >= 10 && hour <= 12
        ? (hour + 12) % 24
        : hour <= 5 || hour >= 22
          ? hour
          : -1;
    return hour <= 11 ? hour : -1;
  });
  return new Set(values).size > 1 ? -1 : (values[0] ?? hour);
}

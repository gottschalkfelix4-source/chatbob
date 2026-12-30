// Local intent detection. These functions only prepare a reviewable form.
// Never infer a write, an account, or an outside recipient from speech.
import { mentionsCell } from "./cellReference";
import { spokenNumbers } from "./taskSpeech";

function sentence(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.?!]+$/, "");
}

const please =
  /^(?:bitte[, ]+)?(?:(?:kannst|könntest|würdest) du (?:bitte )?)?/iu;
const cadence =
  /(?:\b(?:jeden?|jedes|jede[nr]? zweite[nr]?|every)\s+(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|tag|monat|woche|stunde|werktag|arbeitstag|morgen|abend|day|week|month|hour)\b|\b(?:montags|dienstags|mittwochs|donnerstags|freitags|samstags|sonntags|werktags|werktäglich|regelmäßig|täglich|wöchentlich|monatlich|stündlich|daily|weekly|monthly|hourly)\b|\b(?:alle|every) [\p{L}\d.,]+ (?:minuten?|minutes?|min|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?)\b)/iu;
const fileMention =
  /(?:\b(?:datei(?:en|version)?|quell[en]*|anhang|tabelle|dokument|blatt|arbeitsmappe|bericht|vertrag|textdatei|file|document|spreadsheet|version|liste|preisliste)\b|[. ](?:xlsx?|docx?|pptx?|csv|tsv|pdf|txt|md|json|ods|odt)\b|[„»“"])/iu;
const changed =
  /(?:änder|aender|aktualisier|abweichung|neue[nr]? (?:datei)?version|\bchanges?\b|updated|gewechselt)/iu;
const explicitWatch = /^(?:überwache?|beobachte?|monitor)\b/iu;
const selectedPart =
  /\b(?:auswahl|markierung|selection|(?:markiert\w*|ausgewählt\w*|ausgewaehlt\w*|dies\w*|aktuell\w*) (?:zell\w*|bereich|absatz|satz|textstelle|textfeld|stelle|zeile|wert|formel|summe)|(?:selected|current|this) (?:cells?|range|paragraph|sentence|passage|text box|line|value|formula|total))\b/iu;

export function selectionRequest(text: string) {
  const phrase = withoutSourceName(sentence(text));
  return selectedPart.test(phrase) || mentionsCell(phrase);
}
const notifyMe =
  /^(?:(?:gib|geb)e? mir (?:bitte )?bescheid|sag(?:e)? mir(?: bitte)?(?: bescheid)?|melde (?:dich|mir)|(?:informier|benachrichtig|erinner)e? mich|(?:mir )?(?:bitte )?bescheid geben|mich (?:bitte )?(?:benachrichtigen|informieren)|notify me|tell me)\b/iu;
const timing =
  /\b(?:wenn|sobald|falls|bei|only if|whenever|when|as soon as)\b/iu;
const confirmation =
  /\b(?:bescheid|benachrichtig\p{L}*|(?:melde|meld) (?:dich|mir)|sag(?:e)? mir|informier\p{L}*|notify me)\b/iu;
const datedCheck =
  /(?<![\p{L}\d])(?:heute|morgen|übermorgen|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|(?:nächsten|nächster) (?:werk|arbeits)tag|um (?:\d+|halb|viertel)|in \d+ (?:minuten?|stunden?|tagen?|wochen?)|\d{1,2}:\d{2}|\d{1,2}\.\s*(?:\d{1,2}|[\p{L}]+)|\d{4}-\d{2}-\d{2})\b/iu;

// Keep a source named e.g. "Freitag.xlsx" out of the calendar parser.
export function withoutSourceName(text: string) {
  return text
    .replace(/[„"»“][^„"«”\n]{1,250}[“"«”]/gu, " Datei ")
    .replace(
      /(?<![\p{L}\d._-])[\p{L}\d._-]{1,250}\.(?:xlsx?|docx?|pptx?|csv|tsv|pdf|txt|md|json|ods|odt)\b/giu,
      " Datei ",
    );
}

export function watchIntent(text: string) {
  const phrase = sentence(text);
  const indirect = /^(?:bitte[, ]+)?(?:kannst|könntest|würdest) du /iu.test(
    phrase,
  );
  const body = phrase.replace(please, "");
  const directCheck = /^(?:prüfe?|kontrolliere?|check)\b/iu.test(body);
  const directWatch = explicitWatch.test(body);
  const notice = notifyMe.test(body);
  if (
    !indirect &&
    !directCheck &&
    !directWatch &&
    !notice &&
    !/^(?:schau(?:e)?|wenn|sobald|falls|bei)\b/iu.test(body)
  ) {
    return {
      request: false,
      event: false,
      changesOnly: false,
      external: false,
    };
  }
  const lead = withoutSourceName(body).split(
    /\b(?:ob|warum|wie|wann|wo|whether|when|if|how)\b/iu,
    1,
  )[0];
  const check =
    directCheck ||
    /^schau(?:e)?\b.*\bnach\b/iu.test(lead) ||
    (indirect && /\b(?:prüfen|kontrollieren|nachschauen)\b/iu.test(lead));
  const watch =
    directWatch || (indirect && /(?:überwachen|beobachten)$/iu.test(body));
  const external =
    /(?:https?:\/\/|www\.|\b(?:website|webseite|websites|webseiten|webshop|internetseite|onlinepreis|url|link)\b)/iu.test(
      body,
    );
  const target = fileMention.test(body) || external || selectionRequest(body);
  const notify =
    notice ||
    (/^(?:wenn|sobald|falls|bei) /iu.test(body) &&
      /(?:,|dann)\s*(?:sag|meld|informier|benachrichtig|gib)/iu.test(body)) ||
    (indirect &&
      /^mich (?:bei|wenn|sobald|falls) .+\b(?:benachrichtigen|informieren)$/iu.test(
        body,
      ));
  const change = changed.test(body);
  // “Melde dich morgen, wenn …” requests a single check. “Ab morgen”
  // limits when an event watch begins, not how often it should trigger.
  const appointment = notify ? lead.split(timing, 1)[0] : lead;
  const timed =
    cadence.test(lead) ||
    ((check || (notify && timing.test(body))) &&
      target &&
      change &&
      !/\bab\b/iu.test(appointment) &&
      datedCheck.test(spokenNumbers(appointment.toLowerCase())));
  const onChange =
    (watch && target) ||
    (change &&
      (target || watch) &&
      (watch ||
        (notify && timing.test(body)) ||
        (check && (timed || (confirmation.test(body) && timing.test(body))))));
  const only =
    /(?:nur|ausschließlich|erst)\s*,?\s*(?:dann\s*,?\s*)?(?:bei|wenn|falls|sobald|im fall).{0,95}(?:änder|aender|aktualisier|neue[nr]? (?:datei)?version)|only[^.!?]{0,80}chang/iu.test(
      body,
    );
  const every =
    /\b(?:unabhängig|auch (?:wenn|bei|ohne)|selbst wenn|immer benachrichtigen|jedes mal melden)\b/iu.test(
      body,
    );
  return {
    request:
      onChange || ((watch || check || (notify && target && change)) && timed),
    event: onChange && !timed,
    changesOnly: !every && (only || onChange),
    external,
  };
}

export type TaskChange = {
  action: "move" | "edit";
  title: string;
  when: string;
};

const unquote = (value: string) =>
  value
    .trim()
    .replace(/^[„“”"»«']|[„“”"»«']$/gu, "")
    .trim();

export function taskChange(raw: string): TaskChange | undefined {
  const request = sentence(raw);
  const command = request.replace(please, "");
  const indirect = /^(?:bitte[, ]+)?(?:kannst|könntest|würdest) du /iu.test(
    request,
  );
  const direct =
    /^((?:ver)?schiebe?|verlege?|bearbeite?|ändere?)\s+(?:mir\s+)?(?:bitte\s+)?(.+)$/iu.exec(
      command,
    );
  const tail =
    indirect &&
    /^(.+?)\s+((?:ver)?schieben|verlegen|bearbeiten|ändern)$/iu.exec(command);
  if (!direct && !tail) return;
  const verb = direct ? direct[1] : tail ? tail[2] : "";
  const subject = direct ? direct[2] : tail ? tail[1] : "";
  const rest = subject.match(
    /^(?:(?:meine[nr]?|die|den|dies[en]*|das)\s+)?(?:erinnerung|termin|aufgabe)\b(?:\s+(?:bitte|namens))?\s*(.*)$/iu,
  );
  if (!rest) return;
  // Quoted titles may themselves contain time prepositions.
  const quoted = /^[„“”"«»'](.+?)[„“”"«»'](?: +|$)(.*)$/u.exec(rest[1]);
  const body = quoted ? quoted[2] : rest[1];
  if (
    /\b(?:im|aus dem|auf dem|in de[mr]|auf der) (?:arbeitsblatt|blatt|tabelle|dokument|datei|text)\b/iu.test(
      body,
    )
  )
    return;
  const destination = /(?:^|\s)auf\s+/iu.exec(body);
  const action =
    /^(?:(?:ver)?schieb|verleg)/iu.test(verb) ||
    (verb.toLowerCase().startsWith("änder") &&
      destination &&
      datedCheck.test(
        spokenNumbers(body.slice(destination.index).toLowerCase()),
      ))
      ? "move"
      : "edit";
  const split =
    action === "move"
      ? destination ||
        /(?:^|\s)(?:in|um|für(?=\s+(?:heute|morgen|übermorgen|am|nächsten|\d)))\s+/iu.exec(
          body,
        )
      : null;
  const before = split ? body.slice(0, split.index) : body;
  const title = unquote(
    quoted
      ? quoted[1]
      : before.replace(/^(?:an|ans|für|zum|zur|wegen)\s+/iu, ""),
  )
    .replace(/\s+bitte$/iu, "")
    .trim();
  const when = split
    ? body
        .slice(split.index)
        .trim()
        .replace(/^(?:auf|für)\s+/iu, "")
    : "";
  return { action, title, when };
}

function compact(name: string) {
  return sentence(name)
    .toLocaleLowerCase("de-DE")
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
}

export function matchTask(
  title: string,
  tasks: { id: string; title: string }[],
) {
  const normal = (s: string) =>
    compact(s).replace(
      /^(?:den|dem|die|das|der|des|meine[nr]?|ein(?:en|em|er|e)?) /u,
      "",
    );
  const name = normal(title);
  if (!name) return;
  const matches = tasks.filter((task) => normal(task.title) === name);
  if (matches.length === 1) return matches[0].id;
}

type FileName = { id: string; name: string };

// Only suggest the workbook from a visible "Latest version" chip when it
// also matches the editor. An unrelated reminder needs no file dependency.
export function reviewFile<T extends FileName>(
  text: string,
  opened: T | undefined,
  latest: FileName[],
) {
  if (!opened || latest.length !== 1 || latest[0].id !== opened.id) return;
  const phrase = compact(text);
  const stem = compact(opened.name.replace(/\.[a-z\d]{1,6}$/iu, ""));
  const review = phrase.match(
    /\b(?:an (?:die |eine )?|zur )([\p{L}\d]*?)(?:kontrolle|überprüfung|prüfung)$/u,
  );
  const refers =
    review && (!review[1] || (stem.length >= 3 && review[1] === stem));
  if (
    !refers &&
    !/\b(?:diese (?:datei|tabelle|arbeitsmappe)|dieses dokument|this (?:file|spreadsheet|document|workbook)|review (?:it|this))\b/u.test(
      phrase,
    )
  )
    return;
  if (taskSource(text, [opened], []) === opened.id) return opened;
}

export function taskSource(
  text: string,
  related: FileName[],
  listed: FileName[],
  complete = true,
) {
  const watch = watchIntent(text);
  if (watch.external) return;
  const phrase =
    " " + compact(text.replace(/\bpunkt (?=\w{2,5}\b)/giu, " ")) + " ";
  const ext =
    /\.(?:xlsx?|docx?|pptx?|csv|tsv|pdf|txt|md|json|od[st]|rtf|png|jpe?g)\b/i;
  const named =
    ext.test(text) ||
    /[„“"]/.test(text) ||
    /\bpunkt (?:xlsx?|docx?|pptx?|csv|tsv|pdf|txt|md)\b/iu.test(text);
  // Files deliberately attached to the request define the starting scope.
  // Never pick the first entry from a list of multiple plausible sources.
  const files = [
    ...new Map(
      (related.length ? related : listed).map((f) => [f.id, f]),
    ).values(),
  ];
  if (!related.length && (!complete || (!named && !watch.request))) return;
  const hasExtension = ext.test(text);
  const matches = files.filter((f) => {
    const full = compact(f.name);
    const stem = compact(f.name.replace(/\.[a-z\d]{1,6}$/iu, ""));
    if (full && full !== stem && phrase.includes(" " + full + " ")) return true;
    if (
      hasExtension ||
      stem.length < 3 ||
      /^(?:datei|liste|anhang|bericht|quelle|tabelle|dokument)$/.test(stem)
    )
      return false;
    // “Prüfe jeden Freitag …” does not select a workbook named Freitag.
    // A name without its suffix must occur in the place of the file itself.
    const index = phrase.indexOf(" " + stem + " ");
    if (index < 0) return false;
    const before = phrase.slice(0, index);
    if (/\b(?:datei|dokument|tabelle|arbeitsmappe|anhang|quelle)$/.test(before))
      return true;
    if (
      cadence.test(stem) ||
      datedCheck.test(stem) ||
      /^(?:änderungen|aktualisierung|version|uhr)$/.test(stem)
    )
      return false;
    return /(?:^| )(?:die|der|das|den|meine[nr]?|prüfe?|kontrolliere?|beobachte?|überwache?|check|monitor)$/.test(
      before,
    );
  });
  if (matches.length === 1) return matches[0].id;
  const possibleTitle =
    /\b(?:datei|quelle|tabelle|dokument|anhang|arbeitsmappe)\s+(?!(?:auf|am|ab|in|für|jede\p{L}*|alle|immer|wieder|nach|vor|um|gegen|täglich|monatlich|wöchentlich|\p{L}*tags|morgen|heute|übermorgen|bei|ob|und|wenn|sobald|falls|nur|sich|geändert|aktualisiert|ändert|verändert|hat|wird|ist|prüfen|beobachten|überwachen)\b)[\p{L}\d]/iu.test(
      text,
    );
  if (!named && !possibleTitle && !matches.length && related.length === 1)
    return related[0].id;
}

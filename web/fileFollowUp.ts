import type { Msg, Ref } from "./api";

type Output = Ref & { ext: string; actions: string[]; currentRev?: number };

// Match only the user's instruction. Quoted examples, questions about the
// application and requests for another export must not become write proposals.
function normalized(text: string) {
  return text
    .slice(0, 8000)
    .toLowerCase()
    .replace(/"[^"]*"|„[^“”]*[“”]|“[^”]*”|`[^`]*`/gu, " ")
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .replace(/[?!,:;.]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

const readOnly =
  /^(?:(?:ok|bitte|und|jetzt|mal) )*(?:wie|warum|wer|was|wo|welch\w*|wieso|weshalb|wieviel\w*|erkl\w*|zeig\w*|beschreib\w*|sag\w*|pruef\w*|analysier\w*|lies|recherchier\w*|such\w*|how|why|what|when|explain|show|tell|check|find|analyse|analyze)\b|\b(?:mir (?:sagen|zeigen|erklaeren)|nur (?:im chat|erklaeren|als text|antworten)|ohne (?:etwas |die (?:excel|datei|tabelle) )?(?:zu )?(?:aender\w*|bearbeit\w*)|(?:nichts|nicht|keine?) (?:mehr )?(?:aender\w*|bearbeit\w*|veraender\w*|anpassen|hinzufuegen|ersetzen|einfuegen|loeschen)|keine (?:aenderung\w*|bearbeitung)|do not|don't|just explain|how to)\b/;
const otherTask =
  /\b(?:erinner\w*|merk dir|vergiss|einstellungen|passwort|prompt|anleitung|tutorial|python|javascript|vba|code|export\w*|konvertier\w*|convert|download|herunterladen|als (?:eine? )?(?:excel|xlsx|pdf|word|docx|powerpoint|pptx)|(?:neue[nrs]?|zweite[nrs]?|andere[nrs]?|new|another) (?:excel\w*|arbeitsmappe|tabelle|datei|dokument|workbook|spreadsheet|file))\b/;
const create =
  /\b(?:erstelle?|erzeuge?|generiere?|bau[e]?|mache?|create|make|build) (?:mir |uns |bitte |mal |noch )*(?:eine? |an? )?(?:excel\w*|xlsx|arbeitsmappe|datei|tabelle|workbook|spreadsheet)\b/;
const sheet =
  /\b(?:excel\w*|xlsx|tabelle\w*|diagramm\w*|chart|graph|arbeitsmappe|datenblatt|liste|datei|spalte\w*|zeile\w*|zelle\w*|formula\w*|formel\w*|summe\w*|gesamt\w*|eintrag|eintraege|datensaetze|menge\w*|preis\w*|wert\w*|beispiel\w*|muster\w*|kunden?|[a-z]{1,3}\d{1,7}|workbook|spreadsheet|rows?|columns?|cells?|sheet|values?|prices?|quantity|samples?)\b/;
const change =
  /\b(?:aender(?:e|st|n|t)?|abaender\w*|veraender\w*|bearbeit\w*|ueberarbeit\w*|aktualisier\w*|korrigier\w*|ersetz\w*|anpassen|pass(?:e|en)?|erhoeh\w*|reduzier\w*|verringer\w*|senk\w*|verdoppel\w*|rund(?:e|en)?|tausch\w*|umbenenn\w*|benenn\w*|befuell\w*|ausfuell\w*|fuell\w*|eintragen|trag(?:e|en)?|ergaenz\w*|erweiter\w*|(?:hinzu|ein)?fueg\w*|entfern\w*|loesch\w*|streich\w*|setz(?:e|en)?|uebernimm|uebernehmen|schreib\w* (?:noch |bitte |mal )?(?:in|dazu|rein)|enter|fill|populate|replace|edit|update|change|increase|reduce|set|add|append|remove|correct|rename|adjust)\b/;

// An explicit format also disambiguates a message with several generated files.
const formats: Record<string, RegExp> = {
  xlsx: /\b(?:excel\w*|xlsx|arbeitsmappe\w*|spreadsheet|workbook)\b/,
  docx: /\b(?:word(?:datei|dokument)?|docx|textdokument\w*)\b/,
  pptx: /\b(?:power ?point\w*|pptx?|praesentation\w*|folie\w*|slides?|presentation)\b/,
  pdf: /\bpdf\w*\b/,
};

function explicitFormat(q: string) {
  const found = Object.entries(formats).filter(([, pattern]) =>
    pattern.test(q),
  );
  if (found.length > 1) return "mixed";
  return found[0]?.[0];
}

const writingAction =
  /\b(?:kuerz\w*|verkuerz\w*|verlaenger\w*|vereinfach\w*|formuliere?|umformulier\w*|umschreib\w*|uebersetz\w*|straff\w*|verbesser\w*|aktualisier\w*|shorten|rewrite|rephrase|simplify|translate|revise|proofread)\b/;
const prose =
  /\b(?:inhalt\w*|text\w*|titel|ueberschrift\w*|absatz|absaetz\w*|einleitung|kapitel|fazit|schluss|formulierung\w*|satz|saetz\w*|stichpunkt\w*|aufzaehlung\w*|redenotiz\w*|notiz\w*|untertitel|dokument|brief|bericht|text|title|heading\w*|paragraph\w*|intro\w*|summary|notes|bullets?|conclusion|sentence\w*)\b/;
const referent =
  /\b(?:das|hier|dort|daraus|darin|sie|ihn|diesen|diese|dazu|it|this|that|there)\b/;

function textEdit(command: string, ext: string) {
  if (
    /\b(?:neue[nrs]?|zweite[nrs]?|andere[nrs]?|new|another) (?:word\w*|docx|bericht|praesentation|powerpoint|pptx|presentation|document|letter)\b/.test(
      command,
    )
  )
    return false;
  const format = explicitFormat(command);
  if (format && format !== ext) return false;
  if (
    /\b(?:antwort|antworten|meine frage|mein profil|meinen namen|e-mail|reply|my name|profile|mail|passwort|zugangsdaten|modell|preferences|meinen text|folgende[nrs]? text|folgendes|gedicht|poem|anfrage|wetter|the following|my text|nachricht|message|spracheinstellung\w*)\b/.test(
      command,
    )
  )
    return false;
  const subject = prose.test(command) || referent.test(command) || !!format;
  if (/\b(?:formel\w*|zelle\w*|[a-z]{1,3}\d{1,7})\b/.test(command))
    return false;
  if (!subject && /\b(?:zeile\w*|spalte\w*|tabelle\w*)\b/.test(command))
    return false;
  const action = writingAction.exec(command) ?? change.exec(command);
  return (
    !!(
      action &&
      (subject ||
        /^(?:(?:ersetze?|replace) (?:durch|mit|with)|(?:kuerze?|verkuerze?|straffe?|vereinfache?|shorten|rewrite|revise|simplify)(?: (?:bitte|noch|etwas|mehr|please))*)$/.test(
          command,
        ))
    ) ||
    (subject &&
      /\b(?:kuerzer|praegnante[rn]?|einfacher|ausfuehrlicher|formeller|lesbarer|moderner|shorter|longer|more formal|clearer|simpler)\b/.test(
        command,
      )) ||
    /^(?:mach[e]?|make) (?:es|ihn|sie|it) (?:kuerzer|laenger|ausfuehrlicher|shorter|longer)\b/.test(
      command,
    )
  );
}

export function wantsEdit(text: string, ext: string) {
  const q = normalized(text);
  if (!q || otherTask.test(q) || create.test(q)) return false;
  const command = q.replace(
    /^(?:(?:ok|okay|super|danke|bitte|kannst du|koenntest du|wuerdest du|kannst|du|mir|mal|doch|und|dann|jetzt|please|can you|could you|now) )+/,
    "",
  );
  if (
    // German commands can put the negation after the object ("ändere
    // diese Zelle nicht"). Never infer a write from that word order.
    /\b(?:nicht|keinesfalls|niemals)(?: mehr| weiter| jetzt| bitte| an| um| ab| aus| hinzu| loeschen| veraendern)?$/.test(
      command,
    ) ||
    /\b(?:bitte |jetzt |noch )?nicht (?:mehr )?(?:mit|auf|um|aus|durch|zu|gegen|damit|weiter|hier|im|auch|noch|so|sondern)\b/.test(
      command,
    ) ||
    readOnly.test(q) ||
    readOnly.test(command) ||
    /^(?:gibt|ist|sind|war|kann ich|soll ich|hast|hat|wird|wurden?|welche|lassen sich|koennen wir|moechtest du|did|does|is|should|can i)\b/.test(
      command,
    ) ||
    /\b(?:nichts|unveraendert|keinesfalls|nicht (?:mehr )?(?:in|an|in der)|[a-z]+ nicht (?:die|das|den)|keine weiteren|im chat antworten|nur antworten|without changing)\b/.test(
      q,
    )
  )
    return false;
  const action = change.exec(command);
  if (
    /\b(?:nicht|keine?)(?:\s+\w+){0,3}\s+(?:umformulieren|umzuschreiben|kuerzen|uebersetzen|loeschen|aendern|aktualisieren|bearbeiten|umschreiben|ersetzen|korrigieren)\b|\b(?:unveraendert lassen|only explain|don't|do not|without editing)\b/.test(
      q,
    )
  )
    return false;
  if (ext !== "xlsx") return textEdit(command, ext);
  if (
    /\b(?:pptx|powerpoint|docx|word|pdf|praesentation|folie\w*|aufsatz|e-mail schreiben|(?:den|meinen|diesen) text|meinen namen|mein profil)\b/.test(
      q,
    )
  )
    return false;
  const reference =
    sheet.test(q) ||
    /\b(?:dort|hier|darin|daran|dazu|davon|daraus|das|sie|ihn|rein|statt|hinzu|this|that|it|there)\b/.test(
      q,
    );
  if (
    action &&
    (action.index === 0 ||
      reference ||
      /^(?:ich (?:will|moechte)|wir brauchen|i want|bei |in der )/.test(
        command,
      ))
  )
    return true;
  return (
    /^(?:mach[e]? (?:mal |bitte |doch |mir )*(?:aus|daraus)|mach[e]? .{1,90} (?:zu|draus|rein|dazu|mehr|weniger|auf \d+))\b/.test(
      command,
    ) ||
    (reference &&
      /\b(?:auf \S+ (?:setzen|anheben)|(?:soll|sollen|muss|muessen) .{1,90}(?:sein|heissen|stehen|kosten)|weitere[nrs]?|zusaetzlich\w*|dazu|stattdessen|fehlt|fehlen|hinzu|raus|doppelt|\d+ statt|statt \S+ (?:bitte )?\d+)\b/.test(
        q,
      )) ||
    /^(?:bitte )?(?:noch |weitere )?\d+ (?:mehr|weitere|zusaetzliche|more)\b/.test(
      command,
    ) ||
    (sheet.test(q) &&
      /^(?:noch (?:eine?|[0-9]+|zehn|fuenf)|mehr) /.test(command)) ||
    /\b[a-z]{1,3}\d{1,7} (?:bitte )?(?:=|auf|to|soll)\s*\S+/.test(q)
  );
}

// Only a unique file on this branch is eligible. An intervening answer
// must cite it explicitly; a rejected or superseded edit cannot be resumed.
function branchTarget(
  text: string,
  path: Msg[],
  owner: string,
  opened: Ref | undefined,
  outputs: (m: Msg) => Output[],
  edit: boolean,
): Ref | undefined {
  const latest = path.at(-1);
  if (
    !text.trim() ||
    opened?.source ||
    opened?.proposal ||
    !latest ||
    latest.role !== "assistant" ||
    latest.owner !== owner ||
    latest.state !== "done"
  )
    return;
  const format = explicitFormat(normalized(text));
  const eligible = (f: Output) =>
    (!format || f.ext === format) &&
    f.actions.includes("use") &&
    (!edit ||
      (f.actions.includes("edit") &&
        ["xlsx", "docx", "pptx"].includes(f.ext) &&
        wantsEdit(text, f.ext)));
  // Only a private whole document on the immediately preceding turn can
  // become a follow-up. A passage, a search result or another participant's
  // document must never silently become an edit of the complete file.
  const uploaded = () => {
    const user = path.at(-2);
    if (
      !edit ||
      user?.role !== "user" ||
      user.owner !== owner ||
      user.meta.omitFromContext ||
      user.meta.files?.length !== 1 ||
      latest.meta.outputs?.length ||
      latest.meta.generated ||
      (latest.meta.edit && latest.meta.proposalState !== "accepted") ||
      (latest.meta.proposalState && latest.meta.proposalState !== "accepted")
    )
      return;
    const ctx = latest.meta.context?.filter(
      (x: { kind: string }) => x.kind === "file",
    );
    const input = user.meta.files[0];
    if (
      ctx?.length !== 1 ||
      !input ||
      typeof input.name !== "string" ||
      !input.id ||
      input.anchor ||
      input.historical ||
      input.projectSearch ||
      ctx[0].historical ||
      ctx[0].anchor ||
      ctx[0].id !== input.id ||
      ctx[0].rev !== input.rev ||
      !Number.isSafeInteger(input.rev) ||
      input.rev < 1 ||
      !Number.isSafeInteger(input.editableRev) ||
      input.editableRev < input.rev ||
      input.editableRev < (latest.meta.acceptedRev || 0) ||
      (opened && (opened.id !== input.id || opened.rev !== input.editableRev))
    )
      return;
    const ext = input.name.split(".").at(-1)?.toLowerCase();
    if (
      !ext ||
      !["xlsx", "csv", "tsv", "docx", "pptx", "txt", "md"].includes(ext) ||
      (format && format !== ext) ||
      !wantsEdit(text, ["csv", "tsv"].includes(ext) ? "xlsx" : ext)
    )
      return;
    return { id: input.id, rev: input.editableRev, name: input.name, ext };
  };
  if (opened) {
    for (let i = path.length - 1; i >= 0; i--) {
      const m = path[i];
      if (m.owner !== owner) continue;
      const match = outputs(m).find((f) => f.id === opened.id);
      if (!match) continue;
      if (
        eligible(match) &&
        match.rev <= opened.rev &&
        (!match.currentRev || opened.rev >= match.currentRev)
      )
        return opened;
      return;
    }
    return uploaded();
  }
  let candidates = outputs(latest);
  let minRev = 1;
  if (
    candidates.length ||
    latest.meta.outputs?.length ||
    latest.meta.generated
  ) {
    if (
      !format &&
      Math.max(candidates.length, latest.meta.outputs?.length ?? 0) > 1
    )
      return;
  } else {
    if (latest.meta.edit && latest.meta.proposalState !== "accepted") return;
    if (latest.meta.proposalState && latest.meta.proposalState !== "accepted")
      return;
    const refs = latest.meta.context?.filter(
      (x: { kind: string }) => x.kind === "file",
    );
    if (refs?.length !== 1 || refs[0].historical) return;
    const accepted = latest.meta.proposalState === "accepted";
    minRev = accepted ? latest.meta.acceptedRev : refs[0].rev;
    if (!Number.isSafeInteger(minRev)) return;
    candidates = path
      .filter((m) => m.owner === owner)
      .flatMap(outputs)
      .filter((f) => f.id === refs[0].id);
  }
  const matches = candidates.filter((f) => !format || f.ext === format);
  if (!matches.length) return uploaded();
  if (matches.length !== 1 || !eligible(matches[0])) return;
  const file = matches[0];
  return {
    id: file.id,
    name: file.name,
    ext: file.ext,
    rev: Math.max(minRev, file.currentRev ?? file.rev),
  };
}

export function editTarget(...args: ParametersForTarget) {
  return branchTarget(...args, true);
}

type ParametersForTarget = [
  text: string,
  path: Msg[],
  owner: string,
  opened: Ref | undefined,
  outputs: (m: Msg) => Output[],
];

// A question about the generated file must include its real contents. Leave
// unrelated questions in plain chat and never infer edits or outside research.
export function readTarget(...args: ParametersForTarget) {
  const q = normalized(args[0]);
  if (
    !q ||
    otherTask.test(q) ||
    create.test(q) ||
    /\b(?:recherch\w*|such\w*|web|internet|search|online|aktuell\w* nachrichten|neue[nrs]? datei)\b/.test(
      q,
    )
  )
    return;
  if (
    !/^(?:(?:ok|bitte|und|jetzt|mal|kannst du|koenntest du|mir|please|can you|could you) )*(?:wie|warum|wer|was|wo|welch\w*|wieso|weshalb|wieviel\w*|erklaer\w*|zeig\w*|beschreib\w*|sag\w*|pruef\w*|analysier\w*|fass\w*|lies|how|why|what|which|when|where|explain|show|tell|check|find|analyse|analyze|summari[zs]e|summiere|addiere|berechne|ermittle|summe|durchschnitt|mittelwert|minimum|maximum|median|sum|average|calculate)\b/.test(
      q,
    )
  )
    return;
  const acceptedDelta =
    args[1].at(-1)?.meta.proposalState === "accepted" &&
    /^(?:warum|wieso|weshalb|why) (?:[a-z]+ ){0,5}(?:[0-9][0-9 ]* ?(?:[€$£%]|euro|eur|usd|chf|dollar|prozent|percent) (?:mehr|weniger|more|less)|(?:die |der |the )?(?:differenz|unterschied|difference))\b/.test(
      q,
    );
  if (
    !acceptedDelta &&
    !explicitFormat(q) &&
    !/\b(?:drin|darin|datei|berechnung|arbeitsblatt|gesamtsumme|tabellen?|spalten?|zeilen?|zellen?|absatz|absaetz\w*|kapitel|ueberschrift\w*|[a-z]{1,3}\d{1,7}|formel\w*|dokument|therein|inside|document|file|table|rows?|columns?|cells?|paragraph\w*)\b/.test(
      q,
    ) &&
    !(args[3] && (sheet.test(q) || prose.test(q)))
  )
    return;
  return branchTarget(...args, false);
}

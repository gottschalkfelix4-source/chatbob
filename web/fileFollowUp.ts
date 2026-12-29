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
  /\b(?:excel\w*|xlsx|tabelle\w*|arbeitsmappe|datenblatt|liste|datei|spalte\w*|zeile\w*|zelle\w*|formula\w*|formel\w*|summe\w*|gesamt\w*|eintrag|eintraege|datensaetze|menge\w*|preis\w*|wert\w*|beispiel\w*|muster\w*|kunden?|[a-z]{1,3}\d{1,7}|workbook|spreadsheet|rows?|columns?|cells?|sheet|values?|prices?|quantity|samples?)\b/;
const change =
  /\b(?:aender(?:e|st|n|t)?|abaender\w*|veraender\w*|bearbeit\w*|ueberarbeit\w*|aktualisier\w*|korrigier\w*|ersetz\w*|anpassen|pass(?:e|en)?|erhoeh\w*|reduzier\w*|verringer\w*|senk\w*|verdoppel\w*|rund(?:e|en)?|tausch\w*|umbenenn\w*|benenn\w*|befuell\w*|ausfuell\w*|fuell\w*|eintragen|trag(?:e|en)?|ergaenz\w*|erweiter\w*|(?:hinzu|ein)?fueg\w*|entfern\w*|loesch\w*|streich\w*|setz(?:e|en)?|uebernimm|uebernehmen|schreib\w* (?:noch |bitte |mal )?(?:in|dazu|rein)|enter|fill|populate|replace|edit|update|change|increase|reduce|set|add|append|remove|correct|rename|adjust)\b/;

export function wantsEdit(text: string, ext: string) {
  const q = normalized(text);
  if (!q || otherTask.test(q) || create.test(q)) return false;
  const command = q.replace(
    /^(?:(?:ok|okay|super|danke|bitte|kannst du|koenntest du|wuerdest du|kannst|du|mir|mal|doch|und|dann|jetzt|please|can you|could you|now) )+/,
    "",
  );
  if (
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
  if (ext !== "xlsx") return action?.index === 0;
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

// The opened document wins. A closed file may be resumed only from the last
// turn on this branch, with a unique, owned, accessible output.
export function editTarget(
  text: string,
  path: Msg[],
  owner: string,
  opened: Ref | undefined,
  outputs: (m: Msg) => Output[],
): Ref | undefined {
  if (!text.trim() || opened?.source) return;
  const latest = path.at(-1);
  if (
    !latest ||
    latest.role !== "assistant" ||
    latest.owner !== owner ||
    latest.state !== "done"
  )
    return;
  const eligible = (f: Output) =>
    ["docx", "xlsx", "pptx"].includes(f.ext) &&
    f.actions.includes("edit") &&
    f.actions.includes("use");
  if (opened) {
    for (let i = path.length - 1; i >= 0; i--) {
      const m = path[i];
      if (m.owner !== owner) continue;
      const match = outputs(m).find((f) => f.id === opened.id);
      if (!match) continue;
      if (
        eligible(match) &&
        match.rev <= opened.rev &&
        wantsEdit(text, match.ext)
      )
        return opened;
      return;
    }
    return;
  }
  if (!wantsEdit(text, "xlsx")) return;
  const last = outputs(latest);
  if (last.length) {
    const candidates = last.filter((f) => f.ext === "xlsx" && eligible(f));
    if (
      candidates.length !== 1 ||
      (last.length > 1 &&
        !/\b(?:excel\w*|xlsx|tabelle\w*|spreadsheet|workbook)\b/.test(
          normalized(text),
        ))
    )
      return;
    const file = candidates[0];
    return {
      id: file.id,
      name: file.name,
      ext: file.ext,
      rev: file.currentRev ?? file.rev,
    };
  }
  if (latest.meta.proposalState !== "accepted") return;
  const target = latest.meta.context?.find(
    (x: Ref & { kind: string }) => x.kind === "file",
  );
  if (!target || !Number.isSafeInteger(latest.meta.acceptedRev)) return;
  const file = path
    .filter((m) => m.owner === owner)
    .flatMap(outputs)
    .find((f) => f.id === target.id && f.ext === "xlsx" && eligible(f));
  if (file)
    return {
      id: file.id,
      name: file.name,
      ext: file.ext,
      rev: file.currentRev ?? latest.meta.acceptedRev,
    };
}

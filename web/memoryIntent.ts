// Route an explicit command before sending anything to a model. The server
// independently interprets the request and resolves only this user's entries.
export function isMemoryRequest(text: string, activeDocument = false): boolean {
  const q = text
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:bitte|please) /i, "");
  if (
    /^(?:vergiss|vergesse|forget) (?:bitte )?(?:nicht|not|es nicht)\b/i.test(q)
  )
    return false;
  if (
    /^(?:merk(?:e)? dir\b|(?:kannst|könntest) du dir (?:bitte )?merken\b|speichere? (?:dir |das )?(?:als erinnerung|in (?:deinem|dein) gedächtnis)\b|remember\b|vergiss\b|vergesse\b|forget\b|(?:lösche?|entferne) (?:bitte )?(?:die |meine )?erinnerung(?:en)?\b|was wei(?:ß|ss)t du (?:noch )?über mich\b|was hast du (?:dir )?(?:über mich )?(?:gemerkt|gespeichert)\b|zeig(?:e)? mir meine erinnerungen\b|what do you (?:remember|know about me)\b)/i.test(
      q,
    )
  )
    return true;
  if (
    activeDocument &&
    !/\b(?:mein(?:e[nrms]?)?|bevorzugt\w*|erinnerung|präferenz|my|preferred|memory)\b/i.test(
      q,
    )
  )
    return false;
  if (
    !activeDocument &&
    /^(?:ändere|korrigiere|change) (?:bitte )?(?:das|that)(?:[.!?]|$| (?:in|auf|zu|to) |[:,])/i.test(
      q,
    )
  )
    return true;
  return /^(?:ändere?|korrigiere?|aktualisiere?|change|correct|update) (?:bitte )?(?:(?:mein(?:e[nrms]?)?|die|den|das|my|the) )?(?:(?:gespeichert\w*|bevorzugt\w*|preferred) )?(?:erinnerung|präferenz|währung|antwortsprache|sprache|antwortstil|stil|antwortlänge|datumsformat|zahlenformat|ausgabeformat|currency|language|style|memory|date format)\b/i.test(
    q,
  );
}

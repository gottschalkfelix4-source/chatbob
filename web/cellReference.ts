const rowNumbers = [
  "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig",
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
].flatMap((list) => list.split(" ").map((word, i) => [word, i + 1] as const));
const numbers = new Map<string, number>(rowNumbers);
const row = "(?:[1-9]\\d{0,4}|" + [...numbers.keys()].join("|") + ")";
const column = "(?:[a-z]{2,3}(?=\\d)|[a-z])";
const address = new RegExp(
  "(?:^|(?<=[\\s:]))(?:zelle |cell )?(" +
    column +
    ")\\s*(" +
    row +
    ")(?=$|[\\s,.:;?!])",
  "giu",
);
const namedCell = new RegExp(
  "\\b(?:zellen?|zellbereich|bereich|cells?|range) +" +
    column +
    "\\s*(?:\\d+|" +
    row +
    ")\\b",
  "iu",
);
// An explicit address must never quietly become a watch on the current
// selection or on the whole workbook. Names are stripped by the caller.
export function mentionsCell(text: string) {
  return (
    namedCell.test(text) ||
    /!\s*[a-z]{1,3}\d+\b/iu.test(text) ||
    /(?:^|\s)(?:überwache?|beobachte?|monitor) +[a-z]{1,3}\d+\b/iu.test(text)
  );
}

export function cellAnchor(text: string, name: string, current: string) {
  const pos = current.lastIndexOf("!");
  if (
    !/\.(xlsx|csv|tsv)$/i.test(name) ||
    pos <= 0 ||
    /\b(?:blatt|arbeitsblatt|tabelle[n]?blatt|sheet|tab)\b|!\s*[a-z]+\d/iu.test(
      text,
    )
  )
    return;
  const matches = Array.from(text.matchAll(address));
  if (matches.length === 2) {
    const [a, b] = matches;
    const separator = text.slice(a.index! + a[0].length, b.index);
    if (!/^\s*(?::|bis|through|to)\s*$/iu.test(separator)) return;
  } else if (
    matches.length !== 1 ||
    /\b(?:bis|through|range)\b|\w:\w/iu.test(
      text.replace(/\b\d{1,2}:\d{2}\b/g, " "),
    )
  )
    return;
  const cells = matches.map(([, letter, n]) => {
    const row = numbers.get(n.toLowerCase()) ?? Number(n);
    return letter.toUpperCase() + row;
  });
  return current.slice(0, pos + 1) + cells.join(":");
}

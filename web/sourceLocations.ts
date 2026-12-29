// An answer can only prioritize locations in the server's authorized context.
// Model text cannot create a document ID, version, URL, sheet, cell or page reference.
export const pageNumber = (anchor: string) =>
  /^PDF([1-9]\d{0,2})$/.exec(anchor)?.[1];

function matchSheet(before: string, candidates: string[]) {
  if (!before.endsWith("!"))
    return candidates.length === 1 ? candidates[0] : undefined;
  const prefix = before.slice(0, -1).toLowerCase();
  // Prefer the longest matching name if one sheet name is a suffix of another.
  for (const candidate of candidates) {
    const sheet = candidate.slice(0, candidate.lastIndexOf("!")).toLowerCase();
    if (prefix.endsWith("'" + sheet.replaceAll("'", "''") + "'"))
      return candidate;
    if (
      prefix.endsWith(sheet) &&
      !/[\p{L}\p{N}_!]$/u.test(prefix.slice(0, -sheet.length))
    )
      return candidate;
  }
}

export function sourceLocations(
  file: {
    sources?: unknown;
    anchor?: unknown;
    difference?: { target?: unknown; factor?: unknown };
  },
  text: string,
) {
  const all = new Set<string>(
    Array.isArray(file.sources)
      ? file.sources.filter(
          (s: unknown) =>
            typeof s === "string" && s.length > 0 && s.length <= 220,
        )
      : [],
  );
  const first = new Set<string>();
  for (const key of [file.difference?.target, file.difference?.factor]) {
    if (typeof key === "string" && all.has(key)) first.add(key);
  }
  if (typeof file.anchor === "string" && all.has(file.anchor))
    first.add(file.anchor);
  const cells = new Map<string, string[]>();
  let pdf = false;
  for (const anchor of all) {
    if (pageNumber(anchor)) pdf = true;
    const split = anchor.lastIndexOf("!");
    if (split < 0) continue;
    const cell = anchor.slice(split + 1);
    const candidates = cells.get(cell) || [];
    candidates.push(anchor);
    cells.set(cell, candidates);
  }
  if (pdf) {
    for (const match of text.matchAll(
      /(?<![\p{L}\p{N}_])(?:PDF|Seite|Page|S\.)\s*([1-9]\d{0,2})(?![\p{L}\p{N}_])/giu,
    )) {
      const key = "PDF" + match[1];
      if (all.has(key)) first.add(key);
      if (first.size >= 3) break;
    }
  }
  if (cells.size) {
    for (const items of cells.values())
      items.sort((a, b) => b.length - a.length);
    for (const match of text.matchAll(
      /(?<![\p{L}\p{N}_$])\$?([A-Z]{1,3})\$?([1-9]\d{0,4})(?![\p{L}\p{N}_])/giu,
    )) {
      const candidates = cells.get(match[1].toUpperCase() + match[2]);
      if (!candidates) continue;
      const key = matchSheet(
        text.slice(Math.max(0, match.index - 100), match.index),
        candidates,
      );
      if (key) first.add(key);
      if (first.size >= 3) break;
    }
  }
  if (!first.size && all.size === 1) first.add([...all][0]);
  return { first: [...first], other: [...all].filter((a) => !first.has(a)) };
}

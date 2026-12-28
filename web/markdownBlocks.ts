// Split only for progressive rendering. Once complete the original document
// goes through Markdown as a whole (including references between sections).
export function markdownBlocks(text: string, size = 1400): string[] {
  if (text.length < size) return [text];
  const blocks: string[] = [];
  let start = 0,
    fence = "",
    inList = false;
  const lines = /^(.*)\r?\n/gm;
  for (let match = lines.exec(text); match; match = lines.exec(text)) {
    const line = match[1];
    const marker = /^ {0,3}(`{3,}|~{3,}|[$]{2,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim())
        fence = "";
      continue;
    }
    if (marker && (marker[1][0] !== "$" || !marker[2].trim())) {
      fence = marker[1];
      inList = false;
      continue;
    }
    if (line.trim()) {
      if (/^ {0,3}(?:[-+*]|\d{1,9}[.)])\s/.test(line)) inList = true;
      else if (/^\S/.test(line)) inList = false;
      continue;
    }
    const at = lines.lastIndex;
    if (at - start < size || at === text.length) continue;
    const next = text.slice(at, at + 16);
    if (/^\s/.test(next) || (inList && /^(?:[-+*]|\d{1,9}[.)])\s/.test(next)))
      continue;
    blocks.push(text.slice(start, at));
    start = at;
    inList = false;
  }
  blocks.push(text.slice(start));
  return blocks;
}

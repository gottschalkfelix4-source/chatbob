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

export function codeFenceOpen(text: string) {
  let fence = "";
  for (const match of text.matchAll(/^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)/gm)) {
    if (fence) {
      if (match[1].startsWith(fence) && !match[2].trim()) fence = "";
    } else if (match[1][0] !== "`" || !match[2].includes("`")) fence = match[1];
  }
  return !!fence;
}

// Feed only the last, still-changing paragraph through a presentation pass.
// This output never replaces the message used for storage, copy or replay.
function inlinePreview(line: string) {
  if (/^ {0,3}(?:#{1,6}|\x60{1,2}|~{1,2}|\*{1,3}|_{1,2})$/.test(line))
    return "";
  if (!/[*_\x60~]/.test(line) || line.includes("$") || line.includes("]("))
    return line;
  let mark = "",
    at = 0;
  for (const token of line.matchAll(/\\.|[*]+|_+|~+|\x60+/g)) {
    const value = token[0];
    if (value.startsWith("\\")) continue;
    if (mark) {
      if (value === mark) mark = "";
      continue;
    }
    const before = line[token.index - 1],
      after = line[token.index + value.length];
    if (value.length > 2 || (after && /\s/u.test(after))) continue;
    if (before && !/[\s(\[>„“":·—–]/u.test(before)) continue;
    if (value === "_" && after) continue;
    mark = value;
    at = token.index;
  }
  if (!mark) return line;
  if (at + mark.length === line.length) return line.slice(0, at);
  if (mark === "~") return line;
  const content = line.trimEnd();
  // A delimiter can arrive one character per frame.
  return (
    content + (mark.length === 2 && content.endsWith(mark[0]) ? mark[0] : mark)
  );
}

function previewTail(part: string) {
  const pos = part.lastIndexOf("\n") + 1;
  if (part.length - pos > 4096) return part;
  const line = part.slice(pos);
  if (!/[|*_~#\x60]/.test(line) && pos === 0) return part;
  if (
    /^(?: {4}|\t)/.test(line) ||
    codeFenceOpen(part) ||
    /^(?: {0,3})[$]{2}/m.test(part) ||
    /^ {0,3}(\x60{3}|~{3})/.test(line)
  )
    return part;
  const prefix = part.slice(0, pos);
  // A GFM parser cannot recognise a header until the divider has arrived.
  // Show incoming headings in their table positions, with no transient pipes.
  const prev = pos ? part.lastIndexOf("\n", pos - 2) + 1 : 0;
  const separator =
    pos > 0 &&
    /^[\s|:-]*$/.test(line) &&
    /^\s{0,3}\|/.test(part.slice(prev, pos));
  const start = separator ? prev : pos;
  if (
    (start === 0 || /\r?\n\r?\n$/.test(part.slice(0, start))) &&
    part.length - start <= 2048
  ) {
    const header = (separator ? part.slice(prev, pos - 1) : line).trim();
    if (header.startsWith("|") && !/[\\\x60<>]/.test(header)) {
      const cells = header.slice(1).replace(/\|$/, "").split("|");
      if (cells.length <= 32) {
        if (!cells.some((cell) => cell.trim())) return part.slice(0, start);
        const row = cells.map(inlinePreview).join("|");
        return (
          part.slice(0, start) +
          "|" +
          row +
          "|\n|" +
          "---|".repeat(cells.length)
        );
      }
    }
  }
  return prefix + inlinePreview(line);
}

export function previewBlocks(text: string) {
  const parts = markdownBlocks(text);
  const last = parts.length - 1;
  parts[last] = previewTail(parts[last]);
  return parts;
}

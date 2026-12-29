export type Token = {
  trigger: "@" | "/";
  query: string;
  start: number;
  end: number;
};
export function referenceAt(
  text: string,
  start: number,
  end = start,
): Token | undefined {
  if (start !== end || start < 1 || start > text.length) return;
  // Slash commands stand on their own. Never capture paths, URLs or addresses.
  const before = text.slice(0, start);
  if (start === text.length && /^\/[\p{L}\p{N}_-]{0,80}$/u.test(before))
    return { trigger: "/", query: before.slice(1), start: 0, end: start };
  if (start < text.length && !/[\s.,;:!?)}\]]/.test(text[start])) return;
  const match = before.match(/(?:^|[\s([{])@([\p{L}\p{N}\p{M}._-]{0,80})$/u);
  if (!match) return;
  return {
    trigger: "@",
    query: match[1],
    start: start - match[1].length - 1,
    end: start,
  };
}
export function withoutToken(text: string, token: Token) {
  const prefix = text.slice(0, token.start),
    suffix = text.slice(token.end);
  const gap = /\s$/.test(prefix) && /^\s/.test(suffix);
  return { text: prefix + suffix.slice(gap ? 1 : 0), cursor: prefix.length };
}

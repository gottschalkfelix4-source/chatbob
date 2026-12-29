// Remember a visible character, not the pixel offset into a paragraph. Opening
// or resizing the file pane changes every line break above the current row.
export interface ReadingPosition {
  range: Range;
  offset: number;
}

function positionAt(x: number, y: number) {
  const pos = document.caretPositionFromPoint?.(x, y);
  if (pos) return { node: pos.offsetNode, offset: pos.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  if (range) return { node: range.startContainer, offset: range.startOffset };
}

export function rememberLine(
  scroller: HTMLElement,
): ReadingPosition | undefined {
  const content = scroller.firstElementChild;
  if (!content || !scroller.clientWidth) return;
  const box = scroller.getBoundingClientRect();
  const column = content.getBoundingClientRect();
  for (const delta of [15, 42, 72]) {
    const y = box.top + delta;
    if (y >= box.bottom) break;
    for (const x of [column.left + 22, column.left + column.width * 0.52]) {
      const point = positionAt(x, y);
      if (
        !point ||
        point.node.nodeType !== Node.TEXT_NODE ||
        !content.contains(point.node)
      )
        continue;
      const text = point.node as Text;
      if (!text.length) continue;
      const i = Math.min(point.offset, text.length - 1);
      const range = document.createRange();
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const rect = range.getBoundingClientRect();
      if (
        rect.height &&
        rect.bottom > box.top &&
        rect.top < box.bottom &&
        Math.abs(rect.top - y) < 40
      )
        return { range, offset: rect.top - box.top };
    }
  }
}

export function restoreLine(scroller: HTMLElement, bookmark?: ReadingPosition) {
  if (
    !bookmark ||
    !scroller.clientWidth ||
    !scroller.contains(bookmark.range.startContainer)
  )
    return;
  const rect = bookmark.range.getBoundingClientRect();
  if (!rect.height) return;
  const diff =
    rect.top - scroller.getBoundingClientRect().top - bookmark.offset;
  if (Math.abs(diff) > 1) scroller.scrollTop += diff;
}

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { t, type Ref } from "./api";
import { useHub } from "./state";
import { Icon, KindIcon } from "./ui";
import { useDeniedFiles } from "./FileAccess";

// An unchanged file keeps its tab, even on a new revision or a jump to a
// different source. Closing the active tab prefers the next tab to the right.
export function openTab(docs: Ref[], file: Ref) {
  const index = docs.findIndex((f) => f.id === file.id);
  if (index < 0) return [...docs, file];
  if (docs[index] === file) return docs;
  return docs.map((f, i) => (i === index ? file : f));
}
export function adjacentTab(docs: Ref[], id?: string) {
  const pos = docs.findIndex((f) => f.id === id);
  return pos < 0 ? docs.at(-1) : (docs[pos + 1] ?? docs[pos - 1]);
}

export function DocumentTabs() {
  const h = useHub();
  const hidden = useDeniedFiles(h.user.id);
  const strip = useRef<HTMLDivElement>(null);
  const active = h.doc?.id;
  const count = h.docs.length;
  useLayoutEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    function reveal() {
      const tab = bar?.querySelector<HTMLElement>(
        "[aria-pressed=true]",
      )?.parentElement;
      if (!bar || !tab || !bar.clientWidth) return;
      const rect = tab.getBoundingClientRect(),
        box = bar.getBoundingClientRect();
      if (rect.right > box.right - 5)
        bar.scrollLeft += rect.right - box.right + 5;
      else if (rect.left < box.left + 5)
        bar.scrollLeft += rect.left - box.left - 5;
    }
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(bar);
    return () => resize.disconnect();
  }, [active, count, h.docView]);
  function key(event: KeyboardEvent<HTMLButtonElement>, i: number) {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const { key } = event;
    if (key === "Delete") {
      event.preventDefault();
      h.hide(h.docs[i].id);
      return;
    }
    const next =
      key === "Home"
        ? 0
        : key === "End"
          ? count - 1
          : key === "ArrowLeft"
            ? (i + count - 1) % count
            : key === "ArrowRight"
              ? (i + 1) % count
              : -1;
    if (next < 0) return;
    event.preventDefault();
    h.show(h.docs[next]);
    strip.current
      ?.querySelectorAll<HTMLButtonElement>("[aria-pressed]")
      [next].focus({ preventScroll: true });
  }
  if (count < 2) return null;
  // A toolbar can contain both document selectors and real, keyboard-operable
  // close buttons without nesting interactive elements inside a tab.
  return (
    <div
      ref={strip}
      className="docTabs"
      role="toolbar"
      aria-label={t("Geöffnete Dateien", "Open files")}
      aria-orientation="horizontal"
    >
      {h.docs.map((file, i) => {
        const selected = file.id === active;
        const blocked = hidden(file);
        const name = blocked
          ? t("Datei gesperrt", "File unavailable")
          : file.name;
        return (
          <div key={file.id} className="row" data-active={selected}>
            <button
              type="button"
              className="quiet"
              title={blocked ? name : name + " · v" + file.rev}
              aria-pressed={selected}
              aria-controls={"file-panel-" + file.id}
              onClick={() => h.show(file)}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => key(e, i)}
            >
              <KindIcon
                ext={blocked ? "" : file.ext || file.name.split(".").at(-1)}
              />
              <span className="ellipsis">{name}</span>
              {!blocked && <small>v{file.rev}</small>}
            </button>
            <Icon
              label={t("Schließen", "Close") + " · " + name}
              tabIndex={selected ? 0 : -1}
              onClick={() => h.hide(file.id)}
              onKeyDown={(e) => key(e, i)}
            >
              <X aria-hidden="true" />
            </Icon>
          </div>
        );
      })}
    </div>
  );
}

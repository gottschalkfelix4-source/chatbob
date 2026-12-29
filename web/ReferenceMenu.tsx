import { hasOpenDialog } from "./ui";
import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  type KeyboardEvent,
  type RefObject,
  type ChangeEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Bot,
  FileText,
  Folder,
  Slash,
  Wrench,
  NotebookPen,
} from "lucide-react";
import { call, fail, t, type Item, type Obj } from "./api";
import { useHub } from "./state";
import { referenceAt, withoutToken, type Token } from "./referenceToken";
import "./referenceMenu.css";

type Candidate = {
  id: string;
  name: string;
  kind:
    | "file"
    | "project"
    | "collection"
    | "tool"
    | "assistant"
    | "template"
    | "command";
  project?: string;
  rev?: number;
  target?: string;
  local?: boolean;
  external?: boolean;
  shared?: boolean;
  connectionRev?: number;
};
const icons = {
  file: FileText,
  project: Folder,
  collection: BookOpen,
  assistant: Bot,
  tool: Wrench,
  template: NotebookPen,
  command: Slash,
};
function detail(r: Candidate, project?: string) {
  const kind = {
    file: t("Datei", "File"),
    project: t("Neuer Projektchat", "New project chat"),
    collection: t("Wissenssammlung", "Knowledge collection"),
    assistant: t("Assistent", "Assistant"),
    tool: t("Werkzeug prüfen", "Review tool"),
    template: t("Vorlage", "Template"),
    command: t("Befehl", "Command"),
  }[r.kind];
  const where =
    r.kind === "tool"
      ? r.target
      : r.kind === "command"
        ? "Chatbob"
        : r.project
          ? project || t("Aktuelles Projekt", "Current project")
          : r.shared
            ? t("Mit mir geteilt", "Shared with me")
            : t("Eigene Inhalte", "My workspace");
  return [
    kind,
    r.rev ? "v" + r.rev : "",
    where,
    r.local
      ? t("Nur lokal", "Local only")
      : r.external
        ? t("Extern", "External")
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function useReferences({
  input,
  text,
  change,
  disabled,
  canSwitch,
  setMode,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  text: string;
  change: (v: string) => void;
  disabled: boolean;
  canSwitch: boolean;
  setMode: (mode: string) => void;
}) {
  const h = useHub();
  const project = h.chat?.project || h.project?.id;
  const scope = JSON.stringify([
    h.user.id,
    h.page,
    h.cid,
    h.leaf,
    project,
    h.local,
    h.temp,
  ]);
  const [hint, show] = useState<{
      token: Token;
      text: string;
      scope: string;
    }>(),
    [active, focus] = useState(-1),
    [rows, list] = useState<Candidate[]>([]),
    [loading, wait] = useState(false),
    [error, issue] = useState(""),
    [position, place] = useState({
      left: 0,
      top: 0,
      width: 0,
      maxHeight: 0,
      above: false,
    });
  const picking = useRef(false),
    popup = useRef<HTMLDivElement>(null);
  const token =
    !disabled && hint?.text === text && hint.scope === scope
      ? hint.token
      : undefined;
  const current = useRef(token);
  current.current = token;
  useEffect(
    () => () => {
      current.current = undefined;
    },
    [],
  );
  const dismiss = () => {
    show(undefined);
    focus(-1);
  };
  const edit = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    change(el.value);
    const item =
      !(e.nativeEvent as InputEvent).isComposing &&
      referenceAt(el.value, el.selectionStart, el.selectionEnd);
    list([]);
    focus(-1);
    issue("");
    wait(!!item);
    show(item ? { token: item, text: el.value, scope } : undefined);
  };
  useEffect(() => {
    if (!token) {
      if (hint) show(undefined);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      call<Candidate[]>(
        "chat/references",
        "POST",
        {
          trigger: token.trigger,
          query: token.query,
          chat: h.cid,
          project,
          local: h.local,
          temporary: h.temp,
        },
        ctrl.signal,
      )
        .then((items) => {
          if (!ctrl.signal.aborted) list(items);
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) issue((e as Error).message);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) wait(false);
        });
    }, 120);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [token, scope]);
  useLayoutEffect(() => {
    if (!token) return;
    function position() {
      const el = input.current?.closest(".composer");
      if (!el) return;
      const r = el.getBoundingClientRect(),
        v = window.visualViewport;
      const w = v?.width || innerWidth,
        height = v?.height || innerHeight;
      const top = v?.offsetTop || 0;
      const before = r.top - top,
        after = height - (r.bottom - top);
      const above = before >= after;
      const width = Math.min(w - 20, 470, Math.max(r.width, 290));
      place({
        above,
        left: Math.max(10, Math.min(w - width - 10, r.left)),
        width,
        top: above ? r.top - 8 : r.bottom + 8,
        maxHeight: Math.max(72, Math.min(344, (above ? before : after) - 18)),
      });
    }
    position();
    const outside = (e: Event) => {
      if (
        e.target !== input.current &&
        !popup.current?.contains(e.target as Node)
      )
        dismiss();
    };
    const observer = new ResizeObserver(position);
    if (input.current) observer.observe(input.current);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [token]);
  const commands: Candidate[] =
    token?.trigger === "/"
      ? [
          ["models", t("Modelle", "Models")],
          ["filePicker", t("Datei anhängen", "Attach file")],
          ["fast", t("Schnell", "Fast")],
          ["deep", t("Gründlich", "Thorough")],
          ["auto", "Auto"],
          ...(h.can("office")
            ? [["newFile", t("Dokument erstellen", "New document")]]
            : []),
        ]
          .filter(([, label]) =>
            label.toLocaleLowerCase().includes(token.query.toLocaleLowerCase()),
          )
          .map(([id, name]) => ({ id, name, kind: "command" }))
      : [];
  const items = [
    ...rows.filter(
      (x) =>
        x.kind !== "project" ||
        (canSwitch && token?.start === 0 && token.end === text.length),
    ),
    ...commands,
  ];
  const id = (i: number) => "chat-reference-" + i;
  useEffect(() => {
    if (active >= 0)
      document.getElementById(id(active))?.scrollIntoView({ block: "nearest" });
  }, [active]);
  async function pick(r: Candidate) {
    if (!token || picking.current) return;
    picking.current = true;
    const remove = () => {
      const result = withoutToken(text, token);
      change(result.text);
      dismiss();
      requestAnimationFrame(() => {
        if (
          !input.current ||
          input.current.value !== result.text ||
          hasOpenDialog()
        )
          return;
        input.current.focus();
        input.current.setSelectionRange(result.cursor, result.cursor);
      });
    };
    try {
      if (r.kind === "command") {
        remove();
        if (["fast", "deep", "auto"].includes(r.id)) setMode(r.id);
        else h.open(r.id);
        return;
      }
      const changed = t(
        "Der Verweis hat sich geändert. Bitte erneut auswählen.",
        "The reference changed. Please select it again.",
      );
      if (r.kind === "tool") {
        const tool = (await call<Obj[]>("tools")).find((x) => x.id === r.id);
        if (current.current !== token) return;
        if (
          !tool?.active ||
          !tool.connected ||
          tool.rev !== r.rev ||
          tool.connectionRev !== r.connectionRev ||
          (h.local && tool.external)
        )
          throw new Error(changed);
        remove();
        h.open("references", { type: "tool", tool });
        return;
      }
      const item = await call<Item>("items/" + r.id);
      if (current.current !== token) return;
      if (
        item.kind !== r.kind ||
        item.rev !== r.rev ||
        item.project !== r.project ||
        item.meta.archive ||
        !item.actions?.includes(item.kind === "project" ? "edit" : "use")
      )
        throw new Error(changed);
      if (item.kind === "project") {
        if (canSwitch && h.fresh(item.id) !== false) dismiss();
        return;
      }
      remove();
      if (item.kind === "file")
        h.attach({ id: item.id, name: item.name, rev: item.rev });
      if (item.kind === "collection") h.setCollection(item);
      if (item.kind === "assistant") h.open("assistantUse", { o: item });
      if (item.kind === "template") h.open("templateUse", { o: item });
    } catch (error) {
      if (current.current === token) {
        dismiss();
        fail(error);
      }
    } finally {
      picking.current = false;
    }
  }
  function keyboard(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!token || e.nativeEvent.isComposing) return false;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
      return true;
    }
    if (
      e.key === "Tab" ||
      ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
    ) {
      dismiss();
      return false;
    }
    if (loading || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return false;
    if (items.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const index = items.findIndex(
        (r) => active >= 0 && items[active]?.id === r.id,
      );
      focus(
        e.key === "ArrowDown"
          ? (index + 1) % items.length
          : index <= 0
            ? items.length - 1
            : index - 1,
      );
      return true;
    }
    if (e.key === "Enter" && active >= 0 && items[active]) {
      e.preventDefault();
      void pick(items[active]);
      return true;
    }
    return false;
  }
  const { above, ...style } = position;
  const menu = token
    ? createPortal(
        <div
          ref={popup}
          className="refMenu"
          style={{ ...style, transform: above ? "translateY(-100%)" : "none" }}
        >
          <div className="refPrompt" role="status">
            {error ||
              (loading
                ? t("Verweise werden geladen …", "Loading references…")
                : !items.length
                  ? t("Keine passenden Verweise", "No matching references")
                  : items.length +
                    t(
                      " Treffer · ↑↓ wählen, Eingabe übernehmen, Esc schließen",
                      " results · ↑↓ select, Enter choose, Esc close",
                    ))}
          </div>
          <div
            id="chat-reference-list"
            role="listbox"
            aria-label={t("Verweise", "References")}
          >
            {items.map((r, i) => {
              const Icon = icons[r.kind];
              return (
                <div
                  key={r.kind + r.id}
                  role="option"
                  aria-selected={i === active}
                  id={id(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void pick(r)}
                >
                  <Icon aria-hidden />
                  <div>
                    <strong>{r.name}</strong>
                    <small>{detail(r, h.project?.name)}</small>
                  </div>
                </div>
              );
            })}
          </div>
        </div>,
        document.body,
      )
    : null;
  return {
    edit,
    keyboard,
    menu,
    attributes: token
      ? {
          "aria-autocomplete": "list" as const,
          "aria-controls": "chat-reference-list",
          "aria-activedescendant": items[active] ? id(active) : undefined,
        }
      : {},
  };
}

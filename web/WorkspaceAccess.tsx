import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { WifiOff } from "lucide-react";
import { t, type Msg } from "./api";
import { useHub } from "./state";

// Keep the drawer just long enough for the exit animation. Focus and
// interaction are handed back immediately. Switching account, page or modal
// must never keep the previous navigation visible.
export function useNavigationMotion(
  layout: RefObject<HTMLDivElement | null>,
  drawer: boolean,
  mobile: boolean,
  page: string,
  owner: string,
  dialog: boolean,
  collapsed: boolean,
) {
  const [present, keep] = useState<{ page: string; owner: string }>();
  const starting = useRef<number | null>(null);
  const reduced = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const leaving =
    mobile &&
    !drawer &&
    !dialog &&
    present?.page === page &&
    present.owner === owner;
  useLayoutEffect(() => {
    if (mobile && drawer && !dialog) {
      keep({ page, owner });
    } else if (leaving && !reduced()) {
      const end = window.setTimeout(() => keep(undefined), 150);
      return () => window.clearTimeout(end);
    } else {
      keep(undefined);
    }
  }, [drawer, mobile, page, owner, dialog, leaving]);

  const sidebar = () =>
    layout.current?.parentElement?.querySelector<HTMLElement>(".sidebar");
  function beforeToggle() {
    starting.current =
      mobile || reduced()
        ? null
        : (sidebar()?.getBoundingClientRect().width ?? null);
  }
  useLayoutEffect(() => {
    const from = starting.current;
    starting.current = null;
    if (mobile || from === null || reduced()) return;
    const node = sidebar();
    if (!node) return;
    const to = node.getBoundingClientRect().width;
    if (Math.abs(to - from) < 2) return;
    const effect = node.animate(
      [{ flexBasis: from + "px" }, { flexBasis: to + "px" }],
      { duration: 185, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    return () => effect.cancel();
  }, [mobile, collapsed]);
  return { leaving, beforeToggle };
}

export function navigationTrigger(layout: HTMLElement | null) {
  const buttons = layout?.querySelectorAll<HTMLElement>(
    'button[aria-label="' + t("Navigation öffnen", "Open navigation") + '"]',
  );
  return (
    Array.from(buttons ?? []).find(
      (el) => !el.closest("[hidden]") && el.getClientRects().length,
    ) ?? null
  );
}

// Keep focus in the mobile drawer. A popup menu rendered into its own portal
// manages its own keyboard navigation until it closes.
export function useNavigationFocus(
  layout: RefObject<HTMLDivElement | null>,
  drawer: boolean,
  mobile: boolean,
  page: string,
  dialog: boolean,
  dismiss: () => void,
) {
  const previous = useRef({ drawer: false, page });
  useLayoutEffect(() => {
    const was = previous.current;
    previous.current = { drawer: drawer && mobile, page };
    const target = layout.current;
    if (!target) return;
    if (drawer && !mobile) {
      dismiss();
      return;
    }
    if (!drawer && !dialog) {
      if (was.page !== page) target.focus({ preventScroll: true });
      else if (was.drawer)
        (navigationTrigger(target) ?? target).focus({ preventScroll: true });
      return;
    }
    const nav = target.parentElement?.querySelector<HTMLElement>(".sidebar");
    if (!nav || !drawer || !mobile) return;
    nav
      .querySelector<HTMLElement>(".navToggle")
      ?.focus({ preventScroll: true });
    function loop(e: KeyboardEvent) {
      if (
        e.key !== "Tab" ||
        e.defaultPrevented ||
        !nav?.contains(document.activeElement)
      )
        return;
      const all = Array.from(
        nav.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
      ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
      const first = all[0],
        last = all.at(-1);
      if (!first || !last) return;
      if (
        (e.shiftKey && document.activeElement === first) ||
        (!e.shiftKey && document.activeElement === last)
      ) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    window.addEventListener("keydown", loop);
    return () => window.removeEventListener("keydown", loop);
  }, [drawer, mobile, page, dialog, layout]);
}

export function WorkspaceStatus() {
  const {
    cid,
    page,
    user: { id: owner },
  } = useHub();
  const [offline, disconnected] = useState(!navigator.onLine);
  const [notice, set] = useState("");
  useEffect(() => {
    let timer: number;
    function announce(text: string) {
      window.clearTimeout(timer);
      set(text);
      timer = window.setTimeout(() => set(""), 4500);
    }
    function offline() {
      disconnected(true);
      set("");
    }
    function online() {
      disconnected(false);
      announce(t("Browser wieder online.", "Browser back online."));
    }
    // Each activity phase already has a visible label. This region only
    // announces a terminal state, never message text, URLs or token deltas.
    function complete(e: Event) {
      const m = (e as CustomEvent<Msg>).detail;
      if (
        page !== "chat" ||
        !m ||
        m.chat !== cid ||
        m.owner !== owner ||
        m.role !== "assistant"
      )
        return;
      if (m.state === "done")
        announce(t("Antwort fertig.", "Response complete."));
      else if (["stopped", "interrupted"].includes(m.state))
        announce(t("Antwort gestoppt.", "Response stopped."));
      else if (["failed", "restricted"].includes(m.state))
        announce(t("Antwort nicht verfügbar.", "Response unavailable."));
    }
    window.addEventListener("bob:done", complete);
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      clearTimeout(timer);
      set("");
      window.removeEventListener("bob:done", complete);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [cid, owner, page]);
  return (
    <div
      role="status"
      aria-atomic="true"
      className={offline ? "workspaceOffline" : "srText workspaceNotice"}
    >
      {offline ? (
        <>
          <WifiOff aria-hidden="true" />
          {t(
            "Offline · Prüfe die Verbindung.",
            "Offline · Check your connection.",
          )}
        </>
      ) : (
        notice
      )}
    </div>
  );
}

export function ShortcutList() {
  const h = useHub();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? "⌘" : t("Strg", "Ctrl");
  const shift = t("Umschalt", "Shift");
  const space = t("Leertaste", "Space");
  const send = h.user.prefs.ctrlEnter ? mod + " + Enter" : "Enter";
  const rows: [string, [string, string][]][] = [
    [
      t("Arbeitsbereich", "Workspace"),
      [
        [mod + " + K", t("Suchen", "Search")],
        [mod + " + " + shift + " + O", t("Neuer Chat", "New chat")],
        [mod + " + /", t("Tastenkürzel", "Shortcuts")],
        [
          "Tab / " + shift + " + Tab",
          t("Vorwärts / zurück", "Next / previous"),
        ],
        [
          "Esc",
          t("Dialog oder Navigation schließen", "Close dialog or navigation"),
        ],
        [
          "↑ / ↓",
          t(
            "Suchergebnis oder Menüpunkt wählen",
            "Select a result or menu item",
          ),
        ],
      ],
    ],
    [
      t("Gespräch", "Conversation"),
      [
        [shift + " + Esc", t("Zum Eingabefeld", "Focus message field")],
        [send, t("Nachricht senden", "Send message")],
        [shift + " + Enter", t("Neue Zeile", "New line")],
        ["@", t("Referenz einfügen", "Insert reference")],
        ["/", t("Vorlagen und Befehle", "Templates and commands")],
        ...(h.can("voice")
          ? [
              [
                space + " / Enter",
                t("Sprechtaste gedrückt halten", "Hold push-to-talk"),
              ] as [string, string],
            ]
          : []),
      ],
    ],
  ];
  if (h.can("office"))
    rows.push([
      t("Tabelle und Aufteilung", "Sheet and split view"),
      [
        ["← ↑ ↓ →", t("Zelle wechseln", "Move between cells")],
        [
          shift + " + ← ↑ ↓ →",
          t("Zellbereich erweitern", "Extend cell selection"),
        ],
        [
          t("Strg", "Ctrl") + " + " + space,
          t("Spalte auswählen", "Select column"),
        ],
        [shift + " + " + space, t("Zeile auswählen", "Select row")],
        ["F2 / Enter", t("Zelle bearbeiten", "Edit cell")],
        [t("Entf", "Del"), t("Zellinhalt löschen", "Clear cell")],
        ["← / →", t("Trennlinie verschieben", "Move divider")],
        [
          "← / →",
          t("In der Dateileiste wechseln", "Switch files in the document bar"),
        ],
        [
          t("Entf", "Del"),
          t("Fokussierten Dateireiter schließen", "Close the focused file tab"),
        ],
        [t("Pos1", "Home"), t("Aufteilung zurücksetzen", "Reset split view")],
      ],
    ]);
  return (
    <div className="shortcutList">
      {rows.map(([title, items]) => (
        <section key={title}>
          <h3>{title}</h3>
          <dl>
            {items.map(([keys, label]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <kbd>{keys}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

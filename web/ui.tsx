import {
  createContext,
  useContext,
  useId,
  useEffect,
  useState,
  useRef,
  type ReactNode,
  type ComponentProps,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  X,
  LoaderCircle,
  Check,
  AlertCircle,
  ChevronDown,
  Search,
  Ellipsis,
  FileSpreadsheet,
  FileText,
  Presentation,
  Image,
  File,
  type LucideIcon,
} from "lucide-react";
import { t, fail, run, type Obj } from "./api";
import { displayError } from "./errorMessages";
export function Brand({
  small = false,
  name = "Chatbob",
}: {
  small?: boolean;
  name?: string;
}) {
  return (
    <div className="brand">
      <img width={30} height={30} src="./bob.svg" alt="" />
      {!small && <span>{name}</span>}
    </div>
  );
}
export function Icon({
  label,
  children,
  className = "",
  ...rest
}: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      className={"icon " + className}
      aria-label={label}
      title={label}
      {...rest}
    >
      {children}
    </button>
  );
}
export function Busy({ text }: { text?: string }) {
  return (
    <div className="busy" role="status">
      <LoaderCircle className="spin" />
      {text || t("Wird geladen …", "Loading…")}
    </div>
  );
}
export function Issue({
  id,
  error,
  retry,
  pending,
}: {
  id?: string;
  error: unknown;
  retry?: () => void;
  pending?: string;
}) {
  return (
    <div id={id} className="issue" role={pending ? "status" : "alert"}>
      {pending ? <LoaderCircle className="spin" /> : <AlertCircle />}
      <span>
        {pending ??
          displayError(
            String(
              (error as { detail?: string })?.detail ||
                (error as Error)?.message ||
                error,
            ),
            t("de", "en"),
          )}
      </span>
      {retry && (
        <button
          aria-disabled={pending ? true : undefined}
          onClick={pending ? undefined : retry}
        >
          {t("Erneut versuchen", "Retry")}
        </button>
      )}
    </div>
  );
}
export function Empty({
  icon: I,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <section className="empty">
      <I />
      <h3>{title}</h3>
      {children}
    </section>
  );
}
export function KindIcon({ ext = "" }: { ext?: string }) {
  const x = ext.toLowerCase();
  const I = /^(xlsx|ods|csv|tsv)$/.test(x)
    ? FileSpreadsheet
    : x === "pptx"
      ? Presentation
      : /^(png|jpg|webp|jpeg)$/.test(x)
        ? Image
        : /^(txt|md|docx|pdf)$/.test(x)
          ? FileText
          : File;
  return <I className={"fileicon " + x} />;
}
// Radix keeps a closed popup mounted for its exit animation. It must not
// consume the next keyboard shortcut or prevent a composer focus return.
export function hasOpenDialog(includeMenu = false) {
  const open = ':not([inert],[aria-hidden="true"],[data-state="closed"])';
  return !!document.querySelector(
    (includeMenu ? ':is([role="dialog"],[role="menu"])' : '[role="dialog"]') +
      open,
  );
}

// Portalled menu items disappear before a lazy dialog can mount. Remember the
// persistent menu button so keyboard users can return to it after closing.
export function focusTrigger() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const popup = active.closest(".composerPopup");
  if (popup?.id)
    return document.querySelector<HTMLElement>(
      `[aria-controls="${CSS.escape(popup.id)}"]`,
    );
  const id = active.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return id ? document.getElementById(id) : active;
}
export const ModalOpener = createContext<HTMLElement | null>(null);

// Radix can finish closing after the user has already moved to another
// control. Only restore the opener if the outgoing layer still owns focus.
export function focusMoved(event: Event) {
  const active = document.activeElement;
  return (
    active !== null &&
    active !== document.body &&
    event.target instanceof Element &&
    !event.target.contains(active)
  );
}

export function Modal({
  title,
  close,
  children,
  size = "",
  description,
  restoreFocus,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  size?: string;
  description?: string;
  restoreFocus?: () => boolean;
}) {
  const opener = useContext(ModalOpener);
  const focus = useRef(opener ?? focusTrigger());
  const descriptionId = useId();
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          className={"dialog " + size}
          aria-describedby={description ? descriptionId : undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (focusMoved(e)) return;
            if (restoreFocus && !restoreFocus()) return;
            if (document.activeElement?.closest('[role="dialog"]')) return;
            const el = focus.current;
            if (
              el?.isConnected &&
              !el.closest("[hidden],[inert],:disabled") &&
              el.getClientRects().length
            )
              el.focus();
            else if (document.activeElement === document.body)
              document
                .querySelector<HTMLElement>(".main[tabindex='-1']")
                ?.focus({ preventScroll: true });
          }}
        >
          <div className="dialogHead">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Icon label={t("Schließen", "Close")}>
                <X />
              </Icon>
            </Dialog.Close>
          </div>
          {description && (
            <Dialog.Description id={descriptionId}>
              {description}
            </Dialog.Description>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function CheckBox({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: ReactNode;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={!!value}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
      />
      <span>{label}</span>
    </label>
  );
}
export function Find({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const label = placeholder || t("Suchen", "Search");
  return (
    <label className="find">
      <Search />
      <input
        autoFocus={autoFocus}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        placeholder={label}
      />
    </label>
  );
}
export function Action({
  onRun,
  children,
  className = "",
  ...rest
}: Omit<ComponentProps<"button">, "onClick"> & {
  onRun: () => Promise<unknown>;
}) {
  const [pending, set] = useState(false);
  return (
    <button
      type="button"
      className={className}
      {...rest}
      disabled={pending || rest.disabled}
      onClick={async () => {
        if (pending) return;
        set(true);
        try {
          await onRun();
        } catch (e) {
          fail(e);
        } finally {
          set(false);
        }
      }}
    >
      {pending && <LoaderCircle className="spin" />}
      {children}
    </button>
  );
}
export type Option = {
  label: string;
  icon?: LucideIcon;
  click: () => void | Promise<unknown>;
  focusAfter?: () => HTMLElement | null;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
};
export function Drop({
  trigger,
  items,
  label,
  open,
  onOpenChange,
  focusTarget,
  align = "start",
}: {
  trigger?: ReactNode;
  items: (Option | false | null | undefined)[];
  label?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  focusTarget?: () => HTMLElement | null;
  align?: "start" | "end" | "center";
}) {
  const selectedTarget = useRef<Option["focusAfter"]>(undefined);
  return (
    <Menu.Root open={open} onOpenChange={onOpenChange}>
      <Menu.Trigger asChild>
        {trigger || (
          <Icon label={label || t("Mehr", "More")}>
            <Ellipsis />
          </Icon>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          className="menu"
          onCloseAutoFocus={(event) => {
            const target = selectedTarget.current?.() ?? focusTarget?.();
            selectedTarget.current = undefined;
            if (!target?.isConnected) return;
            event.preventDefault();
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: "start" });
          }}
          sideOffset={5}
          align={align}
          collisionPadding={8}
        >
          {items.map((item, i) => {
            if (!item) return null;
            const I = item.icon;
            return (
              <Menu.Item
                className={"option " + (item.danger ? "danger" : "")}
                key={i}
                disabled={item.disabled}
                onSelect={() => {
                  selectedTarget.current = item.focusAfter;
                  run(async () => item.click());
                }}
              >
                {I && <I />}
                <span>
                  {item.label}
                  {item.hint && <small>{item.hint}</small>}
                </span>
                {item.selected && <Check />}
              </Menu.Item>
            );
          })}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
export function Tabs({
  tabs,
  value,
  change,
}: {
  tabs: Record<string, string>;
  value: string;
  change: (k: string) => void;
}) {
  return (
    <div className="tabs">
      {Object.entries(tabs).map(([k, label]) => (
        <button
          type="button"
          key={k}
          aria-pressed={value === k}
          onClick={() => change(k)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
export function Toasts() {
  const [toast, set] = useState<Obj>();
  useEffect(() => {
    let timer: number;
    function show(e: Event) {
      set((e as CustomEvent).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => set(undefined), 6500);
    }
    window.addEventListener("bob:toast", show);
    return () => {
      window.removeEventListener("bob:toast", show);
      clearTimeout(timer);
    };
  }, []);
  return toast ? (
    <div
      className={"toast " + toast.kind}
      role={toast.kind === "error" ? "alert" : "status"}
    >
      {toast.kind === "error" ? <AlertCircle /> : <Check />}
      {toast.kind === "error"
        ? displayError(String(toast.message), t("de", "en"))
        : toast.message}
      {toast.undo && (
        <button
          onClick={() => {
            set(undefined);
            run(toast.undo);
          }}
        >
          {t("Rückgängig", "Undo")}
        </button>
      )}
      <Icon label={t("Schließen", "Close")} onClick={() => set(undefined)}>
        <X />
      </Icon>
    </div>
  ) : null;
}

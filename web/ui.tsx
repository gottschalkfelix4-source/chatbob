import {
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
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="issue" role="alert">
      <AlertCircle />
      <span>{String((error as Error)?.message || error)}</span>
      {retry && (
        <button onClick={retry}>{t("Erneut versuchen", "Retry")}</button>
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
  const focus = useRef(document.activeElement);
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
          aria-describedby={description ? "modal-desc" : undefined}
          onCloseAutoFocus={(e) => {
            if (restoreFocus && !restoreFocus()) {
              e.preventDefault();
              return;
            }
            const el = focus.current;
            if (el instanceof HTMLElement && el.isConnected) {
              e.preventDefault();
              el.focus();
            }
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
            <Dialog.Description id="modal-desc">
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
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
};
export function Drop({
  trigger,
  items,
  label,
  focusTarget,
  align = "start",
}: {
  trigger?: ReactNode;
  items: (Option | false | null | undefined)[];
  label?: string;
  focusTarget?: () => HTMLElement | null;
  align?: "start" | "end" | "center";
}) {
  return (
    <Menu.Root>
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
            const target = focusTarget?.();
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
                onSelect={() => run(async () => item.click())}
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
      {toast.message}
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

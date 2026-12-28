import { useState, useRef, useEffect } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Paperclip,
  Library,
  Globe,
  Folder,
  BookOpen,
  Monitor,
  FilePlus2,
  ChartColumn,
  Camera,
  Plus,
  ChevronRight,
  Check,
  ClipboardPaste,
  CodeXml,
  Settings2,
  Sparkles,
  Search,
  MessageSquare,
  ArrowUpRight,
  RotateCcw,
  BookOpenText,
  PenLine,
  Lock,
  Zap,
  Wrench,
  Bot,
  Brain,
  ChevronLeft,
  Compass,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useHub } from "./state";
import { type Obj, type Model, t, lang, patch, invalidate, run } from "./api";
import { Icon } from "./ui";

function keys(e: React.KeyboardEvent<HTMLDivElement>) {
  if (
    !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) ||
    e.target instanceof HTMLInputElement
  )
    return;
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ),
  );
  if (!items.length) return;
  const i = items.indexOf(e.target as HTMLButtonElement);
  e.preventDefault();
  items[
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? items.length - 1
        : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
  ].focus();
}

interface AddOptions {
  realtime?: () => void;
  receive: (files: File[]) => void;
  upload: () => void;
  camera: () => void;
  focus: () => void;
  web: string;
  setWeb: (x: string) => void;
  mode: string;
  setMode: (x: string) => void;
  params: Obj;
  options: (x: Obj) => void;
  model?: Model;
}
type ToolItem = {
  label: string;
  icon: LucideIcon;
  hint: string;
  act: () => unknown;
  tone?: string;
  show?: boolean;
  tick?: boolean;
};
export function PlusMenu(props: AddOptions) {
  const {
    receive,
    camera,
    upload,
    web,
    setWeb,
    mode,
    setMode,
    model,
    params,
    options,
    focus,
  } = props;
  const h = useHub();
  const [open, toggle] = useState(false),
    [search, query] = useState(""),
    [page, view] = useState("main");
  const ref = useRef<HTMLButtonElement>(null);
  const [width, measure] = useState(768);
  function openTool(act: () => unknown) {
    toggle(false);
    void run(async () => act());
  }
  function selectMode(v: string) {
    setMode(mode === v ? "auto" : v);
    focus();
  }
  const anyFile = h.can("upload");
  const searchService = h.catalog.services.search;
  const items: ToolItem[] = [
    {
      icon: MessageSquare,
      label: t("Echtzeitgespräch", "Realtime conversation"),
      hint: "",
      act: () => props.realtime?.(),
      show: !!props.realtime,
    },
    {
      icon: Paperclip,
      label: t("Fotos & Dateien hinzufügen", "Add photos & files"),
      hint: t("Vom Computer hochladen", "Upload from device"),
      act: upload,
      show: anyFile,
    },
    {
      icon: Library,
      label: t("Aus Bibliothek", "From library"),
      hint: t("Deine Dateien durchsuchen", "Browse your files"),
      act: () => h.open("filePicker"),
    },
    {
      icon: FilePlus2,
      label: t("Neues Dokument", "New document"),
      hint: "Word, Excel, PowerPoint, Whiteboard",
      tone: "blue",
      act: () => h.open("newFile"),
      show: h.can("office"),
    },
    {
      icon: Globe,
      label: t("Websuche", "Web search"),
      hint: t("Aktuelle Informationen finden", "Find current information"),
      tone: "cyan",
      act: () => {
        setWeb(
          web === "always"
            ? searchService?.builtin
              ? "auto"
              : "off"
            : "always",
        );
        focus();
      },
      show: h.can("web") && !!searchService && !h.local,
      tick: web === "always",
    },
    {
      icon: Folder,
      label: t("In einem Projekt arbeiten", "Work in a project"),
      hint: t("Chat im Projekt starten", "Start a chat in a project"),
      act: () => h.go("projects"),
      show: !h.temp,
    },
    {
      icon: Compass,
      label: t("Deep Research", "Deep research"),
      hint: t("Mehrere Quellen auswerten", "Explore multiple sources"),
      act: () => selectMode("research"),
      show: h.can("research") && !!searchService && !h.local,
      tick: mode === "research",
    },
    {
      icon: Camera,
      label: t("Foto aufnehmen", "Take photo"),
      hint: t("Kamera verwenden", "Use camera"),
      tone: "green",
      act: () => h.open("camera", { receive, camera, type: "camera" }),
      show: anyFile,
    },
    {
      icon: Monitor,
      label: t("Bildschirmfoto aufnehmen", "Capture screenshot"),
      hint: t("Fenster oder Bildschirm wählen", "Choose a window or screen"),
      act: () => h.open("screen", { receive, type: "screen" }),
      show: anyFile,
    },
    {
      icon: ChartColumn,
      label: t("Tabellen analysieren", "Analyze tables"),
      hint: t("Berechnen und visualisieren", "Calculate and visualize"),
      tone: "green",
      act: () => h.open("analysis"),
      show: h.can("office"),
    },
    {
      icon: BookOpen,
      label: t("Wissenssammlung", "Knowledge collection"),
      hint: t("Quellen hinzufügen", "Add sources"),
      act: () => h.open("references", { type: "collection" }),
      show: h.can("knowledge"),
    },
    {
      icon: Bot,
      label: t("Assistent oder Vorlage", "Assistant or template"),
      hint: t("Aus deinem Arbeitsbereich", "From your workspace"),
      act: () => h.open("references", { type: "@" }),
    },
    {
      icon: CodeXml,
      label: t("Code-Arbeitsbereich", "Code workspace"),
      hint: "HTML, JavaScript, Python",
      act: () => h.open("code", { src: "", lang: "py" }),
      show: h.can("code"),
    },
    {
      icon: ClipboardPaste,
      label: t("Aus Zwischenablage", "Paste from clipboard"),
      hint: "",
      act: async () => {
        for (const entry of await navigator.clipboard.read()) {
          const mime = entry.types.find((s) => s.startsWith("image/"));
          if (mime && anyFile)
            receive([
              new File(
                [await entry.getType(mime)],
                "Bild." + (mime.split("/")[1] || "png"),
                { type: mime },
              ),
            ]);
          else if (entry.types.includes("text/plain"))
            h.insert(await (await entry.getType("text/plain")).text());
        }
      },
    },
    {
      icon: Wrench,
      label: t("Werkzeuge", "Tools"),
      hint: t("Verfügbare Dienste öffnen", "Browse available services"),
      act: () => h.go("explore"),
      show: h.can("tools"),
    },
    {
      icon: Settings2,
      label: t("Modellparameter", "Model parameters"),
      hint: t("Nur für diesen Chat", "For this chat only"),
      act: () => h.open("params", { params, options, model }),
      show: !!model,
    },
  ];
  const modes: ToolItem[] = [
    {
      icon: Sparkles,
      label: "Auto",
      hint: t("Standardeinstellungen", "Use defaults"),
      act: () => selectMode("auto"),
      tick: mode === "auto",
    },
    {
      icon: Zap,
      label: t("Schnell", "Fast"),
      hint: t("Kurz und vollständig", "Brief and complete"),
      act: () => selectMode("fast"),
      tick: mode === "fast",
    },
    {
      icon: Brain,
      label: t("Gründlich", "Thorough"),
      hint: t("Ausführliche Antwort", "Detailed reply"),
      act: () => selectMode("deep"),
      tick: mode === "deep",
    },
    {
      icon: BookOpenText,
      label: t("Lernen", "Learn"),
      hint: t("Üben und nachfragen", "Practice and ask questions"),
      act: () => selectMode("learn"),
      tick: mode === "learn",
    },
    {
      icon: PenLine,
      label: t("Schreiben", "Write"),
      hint: t("An Texten arbeiten", "Work on a text"),
      act: () => selectMode("write"),
      tick: mode === "write",
    },
    ...["off", "auto", "always"].map((state, i) => ({
      icon: Globe,
      label: [
        t("Websuche aus", "Web search off"),
        t("Websuche automatisch", "Automatic web search"),
        t("Immer suchen", "Always search"),
      ][i],
      hint: "",
      act: () => {
        setWeb(state);
        focus();
      },
      show: h.can("web") && !!searchService && !h.local,
      tick: web === state,
    })),
  ];
  const visible = (
    search ? [...items, ...modes] : page === "main" ? items : modes
  ).filter(
    (item) =>
      item.show !== false &&
      (item.label + " " + item.hint)
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  function change(yes: boolean) {
    if (yes) {
      measure(ref.current?.closest(".composer")?.clientWidth || 768);
      view("main");
      query("");
    }
    toggle(yes);
  }
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger asChild>
        <Icon
          ref={ref}
          className="addTool"
          label={t("Anhänge und Werkzeuge", "Attachments and tools")}
        >
          <Plus />
        </Icon>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="composerPopup plusPopup"
          onKeyDown={keys}
          aria-label={t("Anhänge und Werkzeuge", "Attachments and tools")}
          style={{ width: width + 2 }}
          side={h.cid ? "top" : "bottom"}
          align="start"
          alignOffset={-8}
          sideOffset={12}
          collisionPadding={8}
        >
          {page === "modes" && (
            <button className="pickerLine" onClick={() => view("main")}>
              <ChevronLeft />
              {t("Zurück", "Back")}
            </button>
          )}
          {visible.map(({ icon: I, label, hint, act, tone, tick }) => (
            <button
              type="button"
              className={"pickerLine " + (tone || "")}
              key={label}
              onClick={() => openTool(act)}
              aria-label={label}
            >
              <I />
              <span>{label}</span>
              {hint && <small>{hint}</small>}
              {tick && <Check className="tick" />}
            </button>
          ))}
          {!search && page === "main" && (
            <button className="pickerLine" onClick={() => view("modes")}>
              <Sparkles />
              {t("Arbeitsweise", "Mode")}
              <ChevronRight className="tick" />
            </button>
          )}
          <label className="pickSearch">
            <Search />
            <input
              placeholder={t("Werkzeuge suchen", "Find tools")}
              aria-label={t("Werkzeuge durchsuchen", "Search tools")}
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          </label>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
const effortLabel = (v: string) =>
  (
    ({
      none: t("Aus", "Off"),
      minimal: "Minimal",
      low: t("Gering", "Low"),
      medium: t("Mittel", "Medium"),
      high: t("Hoch", "High"),
      xhigh: t("Sehr hoch", "Extra high"),
      max: t("Maximal", "Maximum"),
      auto: "Auto",
    }) as Obj
  )[v] || v;
export function ModelMenu({
  model,
  mode,
  params,
  options,
}: {
  model?: Model;
  mode: string;
  params: Obj;
  options: (v: Obj) => void;
}) {
  const h = useHub();
  const [open, toggle] = useState(false),
    [page, view] = useState("models");
  const available = h.catalog.models.filter((x) => !h.local || !x.external);
  const manual = model?.params?.reasoning_effort;
  const offered: string[] = model?.effort?.length
    ? model.effort
    : manual && model?.effortSource !== "unsupported"
      ? ["low", "medium", "high"]
      : [];
  const active = offered.filter((v) => v !== "auto" && v !== "none");
  const useMode =
    model?.effort?.length &&
    (manual || model?.effortSource === "airouter-docs");
  const configured =
    (useMode && mode === "fast" && active[0]) ||
    (useMode && mode === "deep" && active.at(-1)) ||
    (manual
      ? h.user.prefs.params?.reasoning_effort ||
        h.user.defaults?.params?.reasoning_effort ||
        manual
      : model?.effortDefault);
  const preset =
    model?.effortAliases?.[configured] ??
    (configured === "auto" && model?.effortDefault
      ? model.effortDefault
      : configured);
  // Keep the provider's unspecified default distinct from explicit levels.
  const implicit = !offered.includes(preset) && !offered.includes("auto");
  const levels = implicit ? ["auto", ...offered] : offered;
  const supported = levels.length > 1 && h.models.length === 1;
  const requested = params.settings?.reasoning_effort;
  const value = offered.includes(requested)
    ? requested
    : offered.includes(preset)
      ? preset
      : "auto";
  const index = levels.indexOf(value);
  const effortTitle = t("Denkaufwand", "Reasoning effort");
  const slider = useRef<HTMLInputElement>(null);
  const recent: string[] = h.user.prefs.recent || [];
  const label = model
    ? h.models.length > 1
      ? t("Vergleich", "Compare") + " · " + h.models.length
      : model.name
    : t("Modell wählen", "Select model");
  const dest =
    model &&
    model.provider +
      " · " +
      (model.external ? t("Extern", "External") : t("Lokal", "Local")) +
      " · " +
      model.target;
  function setEffort(next?: string) {
    const settings = { ...params.settings };
    if (next && !(implicit && next === "auto"))
      settings.reasoning_effort = next;
    else delete settings.reasoning_effort;
    options({ ...params, settings });
  }
  function choose(id: string) {
    if (!id) return;
    h.choose([id]);
    toggle(false);
    run(async () => {
      await patch("profile", {
        recent: Array.from(new Set([id, ...recent])).slice(0, 8),
      });
      await invalidate("boot");
    });
  }
  function shift(yes: boolean) {
    toggle(yes);
    view(supported ? "effort" : "models");
  }
  const defaults = [
    h.user.prefs.model,
    h.user.defaults?.model,
    available[0]?.id,
  ];
  const preferred = defaults.find((id) => available.some((m) => m.id === id));
  return (
    <Popover.Root open={open} onOpenChange={shift}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={supported ? effortTitle + " · " + dest : dest}
          className="quiet modelChoose"
          aria-label={
            label +
            (supported ? " · " + effortTitle + " " + effortLabel(value) : "") +
            (dest ? " · " + dest : "")
          }
        >
          <span className="ellipsis">{label}</span>
          {supported && <em>{effortLabel(value)}</em>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={h.cid ? "top" : "bottom"}
          align="center"
          sideOffset={10}
          collisionPadding={9}
          className="composerPopup modelPopup"
          onKeyDown={keys}
          aria-label={
            page === "effort" && supported
              ? effortTitle
              : t("Modell wählen", "Select model")
          }
          onOpenAutoFocus={(event) => {
            if (!slider.current) return;
            event.preventDefault();
            slider.current.focus({ preventScroll: true });
          }}
        >
          {page === "effort" && supported ? (
            <div className="effort">
              <div className="effortHeader">
                <Zap />
                <button
                  className="quiet"
                  aria-label={
                    t("Modell auswählen", "Choose a model") + " · " + label
                  }
                  onClick={() => view("models")}
                >
                  <b>{effortLabel(value)}</b>
                  <span>
                    {label} <ChevronRight />
                  </span>
                </button>
                <Icon
                  label={t("Aufwand zurücksetzen", "Reset effort")}
                  onClick={() => setEffort()}
                >
                  <RotateCcw />
                </Icon>
              </div>
              <div
                className="effortTrack"
                style={
                  {
                    "--progress": (100 * index) / (levels.length - 1) + "%",
                  } as React.CSSProperties
                }
              >
                <div className="effortStops" aria-hidden="true">
                  {levels.map((level) => (
                    <i key={level} />
                  ))}
                  <span />
                </div>
                <input
                  ref={slider}
                  type="range"
                  min="0"
                  max={levels.length - 1}
                  aria-label={effortTitle}
                  aria-valuetext={effortLabel(value)}
                  step="1"
                  value={index}
                  onChange={(e) => setEffort(levels[Number(e.target.value)])}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="pickHeading">
                {t("Modell auswählen", "Choose a model")}
              </div>
              {preferred && (
                <button
                  className="pickerLine"
                  onClick={() => choose(preferred)}
                >
                  {t("Standard", "Default")}
                </button>
              )}
              {available.map((m) => (
                <button
                  key={m.id}
                  className="pickerLine"
                  title={m.target}
                  onClick={() => choose(m.id)}
                >
                  <span>
                    {m.name}
                    {(m.external ||
                      available.some(
                        (n) => n.id !== m.id && n.name === m.name,
                      )) && (
                      <small>
                        {m.provider} ·{" "}
                        {m.external
                          ? t("Extern", "External")
                          : t("Lokal", "Local")}
                      </small>
                    )}
                  </span>
                  {h.models.includes(m.id) && <Check className="tick" />}
                </button>
              ))}
              <hr />
              <button
                className="pickerLine"
                onClick={() => {
                  toggle(false);
                  h.open("models");
                }}
              >
                {t("Alle Modelle & Vergleich", "All models & comparison")}
                <ChevronRight className="tick" />
              </button>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function Transfer({
  pending,
  submit,
  cancel,
}: {
  pending: Obj;
  submit: () => Promise<void>;
  cancel: () => void;
}) {
  const { plan } = pending;
  const [busy, sending] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const text = plan.search
    ? t("Websuche verwenden?", "Use web search?")
    : plan.targets.length > 1
      ? t("Modelle vergleichen?", "Compare models?")
      : plan.context.some((x: Obj) => x.kind === "file")
        ? t("Auswahl mitsenden?", "Include selection?")
        : t("Verlauf mitsenden?", "Include history?");
  const destinations = Array.from(
    new Set(
      [...plan.targets.map((x: Obj) => x.provider), plan.search?.target].filter(
        Boolean,
      ),
    ),
  ).join(", ");
  return (
    <div
      className="transfer"
      role="group"
      aria-label={text}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) cancel();
      }}
    >
      <div className="transferBody">
        <strong>{text}</strong>
        <small>
          {destinations} · {plan.turns}{" "}
          {t("frühere Nachrichten", "earlier messages")}
        </small>
        <details>
          <summary>{t("Details", "Details")}</summary>
          {plan.targets.map((d: Obj) => (
            <p key={d.id}>
              {d.model} · {d.target}
              <br />
              {t("Eingabe etwa", "Input estimate")} {d.budget.input} ·{" "}
              {t("Ausgabe maximal", "Max output")}{" "}
              {d.budget.output.toLocaleString(lang)} ·{" "}
              {d.budget.cost == null
                ? t("Preis unbekannt", "Price unknown")
                : d.budget.cost + " " + d.currency}
            </p>
          ))}
          {plan.search && (
            <p>
              {plan.search.target} · {plan.search.queries?.join(" · ")}
            </p>
          )}
          {plan.context.map((c: Obj, i: number) => (
            <p key={i}>
              {c.name || c.kind} {c.rev ? "v" + c.rev : ""} {c.anchor}
            </p>
          ))}
        </details>
      </div>
      <div className="row">
        <button
          disabled={busy}
          onClick={cancel}
          type="button"
          className="quiet"
        >
          {t("Abbrechen", "Cancel")}
        </button>
        <button
          ref={ref}
          disabled={busy}
          type="button"
          className="primary"
          onClick={() =>
            run(async () => {
              sending(true);
              try {
                await submit();
              } finally {
                sending(false);
              }
            })
          }
        >
          {t("Senden", "Send")}
        </button>
      </div>
    </div>
  );
}

import { useState, useRef, useEffect, useLayoutEffect } from "react";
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
import { modelBlock, modelStatus } from "./modelReadiness";
import { useHub } from "./state";
import { type Obj, type Model, t, region, patch, invalidate, run } from "./api";
import { Icon, focusMoved } from "./ui";
import { BudgetWarnings } from "./BudgetNotice";
import { EffortSlider } from "./EffortSlider";

function keepNewFocus(event: Event) {
  if (focusMoved(event)) event.preventDefault();
}

// A keyboard reopen can reuse the exiting portal. Radix fires
// onOpenAutoFocus only when the focus scope is first mounted.
function usePopupFocus(open: boolean) {
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = popup.current;
    if (!open || !node || node.contains(document.activeElement)) return;
    const first =
      node.querySelector<HTMLInputElement>('input[type="range"]') ??
      node.querySelector<HTMLButtonElement>("button:not(:disabled)");
    first?.focus({ preventScroll: true });
  }, [open]);
  return popup;
}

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
  const popup = usePopupFocus(open);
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
      show:
        h.can("web") &&
        !!searchService &&
        !h.local &&
        !h.project?.meta.isolated,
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
      show:
        h.can("research") &&
        !!searchService &&
        !h.local &&
        !h.project?.meta.isolated,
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
      show:
        h.can("tools") &&
        !h.project?.meta.isolated &&
        h.project?.meta.tools?.length !== 0,
    },
    {
      icon: Settings2,
      label: t("Modellparameter", "Model parameters"),
      hint: t("Nur für diesen Chat", "For this chat only"),
      act: () => h.open("params", { params, options, model, mode }),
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
      show:
        h.can("web") &&
        !!searchService &&
        !h.local &&
        !h.project?.meta.isolated,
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
      view("main");
      query("");
    }
    toggle(yes);
  }
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Anchor aria-hidden="true" className="plusAnchor" />
      <Popover.Trigger asChild>
        <Icon
          className="addTool"
          label={t("Anhänge und Werkzeuge", "Attachments and tools")}
        >
          <Plus />
        </Icon>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="composerPopup plusPopup"
          ref={popup}
          inert={!open}
          aria-hidden={!open || undefined}
          onCloseAutoFocus={keepNewFocus}
          onKeyDown={keys}
          aria-label={t("Anhänge und Werkzeuge", "Attachments and tools")}
          data-center={!h.cid || undefined}
          side={h.cid ? "top" : "bottom"}
          align="start"
          sideOffset={4}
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
  const popup = usePopupFocus(open);
  const previous = useRef<number | null>(null);
  const direction = useRef(0);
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
    const restored = levels.includes(preset) ? preset : "auto";
    direction.current = Math.sign(levels.indexOf(next ?? restored) - index);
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
    if (yes) {
      previous.current = null;
      direction.current = 0;
      view(supported ? "effort" : "models");
    }
  }
  function switchPicker() {
    previous.current = popup.current?.offsetHeight ?? null;
    view("models");
  }
  useLayoutEffect(() => {
    const node = popup.current;
    if (!node || !open || previous.current === null) return;
    const height = previous.current;
    previous.current = null;
    const first = node.querySelector<HTMLButtonElement>(".pickerLine:enabled");
    first?.focus({ preventScroll: true });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const motion = node.animate(
      [
        { height: height + "px", overflow: "hidden" },
        { height: node.offsetHeight + "px", overflow: "hidden" },
      ],
      { duration: 185, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    return () => motion.cancel();
  }, [page, open]);
  const defaults = [
    h.user.prefs.model,
    h.user.defaults?.model,
    available.find((m) => !modelBlock(m))?.id,
  ];
  const preferred = defaults.find((id) =>
    available.some((m) => m.id === id && !modelBlock(m)),
  );
  return (
    <Popover.Root open={open} onOpenChange={shift}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={dest}
          className="quiet modelChoose"
          data-size={supported && label.length >= 11 ? "long" : undefined}
          aria-label={
            label +
            (supported ? " · " + effortTitle + " " + effortLabel(value) : "") +
            (dest ? " · " + dest : "")
          }
        >
          <span className="choiceLabel" key={model?.id}>
            <span className="ellipsis">{label}</span>
            {supported && <em key={value}>{effortLabel(value)}</em>}
          </span>
          {supported && (
            <span className="choiceHint" aria-hidden="true">
              {t("Aufwand auswählen", "Select effort")}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={h.cid ? "top" : "bottom"}
          ref={popup}
          align="end"
          sideOffset={8}
          collisionPadding={9}
          className="composerPopup modelPopup"
          inert={!open}
          aria-hidden={!open || undefined}
          onCloseAutoFocus={keepNewFocus}
          data-view={page}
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
            <div className="effort" data-direction={direction.current}>
              <div className="effortHeader">
                <Zap aria-hidden="true" />
                <button
                  className="quiet"
                  aria-label={
                    t("Modell auswählen", "Choose a model") + " · " + label
                  }
                  onClick={switchPicker}
                >
                  <b key={value}>{effortLabel(value)}</b>
                  <span title={label}>
                    <span className="ellipsis">{label}</span>
                    <ChevronRight />
                  </span>
                </button>
                <Icon
                  label={t("Aufwand zurücksetzen", "Reset effort")}
                  className="effortReset"
                  onClick={(event) => {
                    if (
                      !window.matchMedia("(prefers-reduced-motion: reduce)")
                        .matches
                    )
                      event.currentTarget
                        .querySelector("svg")
                        ?.animate(
                          [
                            { transform: "rotate(0deg)" },
                            { transform: "rotate(-360deg)" },
                          ],
                          { duration: 350, easing: "ease-out" },
                        );
                    setEffort();
                  }}
                >
                  <RotateCcw />
                </Icon>
              </div>
              <EffortSlider
                key={model?.id}
                input={slider}
                name={effortTitle}
                labels={levels.map(effortLabel)}
                index={index}
                onSelect={(i) => setEffort(levels[i])}
              />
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
                  disabled={!!modelBlock(m)}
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
                    {modelStatus(m) && <small>{modelStatus(m)}</small>}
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
  const search = plan.search;
  const publicHosts = search?.publicHosts?.length ? search.publicHosts : null;
  const destinations = Array.from(
    new Set(
      [
        ...plan.targets.map((x: Obj) => x.provider),
        !publicHosts && search?.target,
      ].filter(Boolean),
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
        {search?.queries?.length > 0 && (
          <div
            className="transferQueries"
            role="group"
            aria-label={t("Suchbegriffe", "Search terms")}
          >
            {search.queries.map((query: string, index: number) => (
              <bdi key={index}>{query}</bdi>
            ))}
          </div>
        )}
        {publicHosts && (
          <small className="transferTargets">
            <b>{t("Suchdienste", "Search services")}</b>{" "}
            {publicHosts.join(", ")}
            {search.maxPages > 0 && (
              <>
                {" "}
                · {t("bis zu", "up to")} {search.maxPages}{" "}
                {search.maxPages === 1
                  ? t("Seitenabruf", "page visit")
                  : t("Seitenabrufe", "page visits")}
              </>
            )}
          </small>
        )}
        <small>
          {publicHosts && <b>{t("Chatanbieter", "Chat provider")} </b>}
          {destinations} · {plan.turns}{" "}
          {t("frühere Nachrichten", "earlier messages")}
          {search &&
            plan.context
              .filter((c: Obj) => c.kind === "file")
              .map((c: Obj, i: number) => (
                <span key={i}>
                  {" "}
                  · <bdi>{c.name}</bdi> v{c.rev}
                </span>
              ))}
        </small>
        <BudgetWarnings targets={plan.targets} />
        {plan.search?.sourceBytes != null && (
          <small className="transferLimit">
            {t(
              "Für die Webbelege bleiben insgesamt",
              "Space for web evidence is limited to",
            )}{" "}
            {plan.search.sourceBytes.toLocaleString(region)}{" "}
            {t(
              "Bytes. Lange Auszüge werden gekürzt.",
              "bytes. Long excerpts will be shortened.",
            )}
          </small>
        )}
        <details>
          <summary>{t("Details", "Details")}</summary>
          {plan.targets.map((d: Obj) => (
            <p key={d.id}>
              {d.model} · {d.target}
              <br />
              {t("Eingabe etwa", "Input estimate")} {d.budget.input} ·{" "}
              {t("Ausgabe maximal", "Max output")}{" "}
              {d.budget.output.toLocaleString(region)} ·{" "}
              {d.budget.cost == null
                ? t("Preis unbekannt", "Price unknown")
                : d.budget.cost + " " + d.currency}
            </p>
          ))}
          {plan.search && (
            <p>
              {plan.search.target} · {plan.search.queries?.join(" · ")}
              {plan.search.deep && (
                <>
                  <br />
                  {t(
                    "Alle Modelle zusammen bis zu",
                    "All models combined, up to",
                  )}{" "}
                  {plan.search.maxCalls} {t("Suchanfragen", "search requests")}{" "}
                  · {plan.search.maxPages} {t("Seitenabrufe", "page visits")} ·{" "}
                  {plan.search.options.timeout} s {t("je Modell", "per model")}
                  {plan.search.retained?.map((s: Obj, i: number) => (
                    <span key={i}>
                      <br />
                      {t("Gespeicherter Beleg", "Saved evidence")} [{i + 1}]{" "}
                      {s.origin} · {s.title}
                    </span>
                  ))}
                </>
              )}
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

import { useId, useState } from "react";
import { Activity as Pulse, ChevronDown } from "lucide-react";
import { type Obj, t } from "./api";
import "./answerActivity.css";

const phases = [
  "thinking",
  "search",
  "fetch",
  "analyze",
  "writing",
  "edit",
  "code",
  "compose",
  "build",
  "preview",
  "save",
] as const;
type Phase = (typeof phases)[number];
type Activity = { phase: Phase; host?: string; ext?: string };
type Step = Activity & { ms: number; duration?: number };

function isPhase(value: unknown): value is Phase {
  return typeof value === "string" && phases.some((phase) => phase === value);
}

function extension(value: unknown) {
  if (typeof value === "string" && /^(?:xlsx|pdf|pptx|docx)$/i.test(value))
    return value.toLowerCase();
}

function activity(phase: Phase, host?: unknown, ext?: unknown): Activity {
  if (phase === "fetch") return { phase, host: hostLabel(host) };
  if (["compose", "build", "preview", "edit", "save"].includes(phase)) {
    const format = extension(ext);
    if (format) return { phase, ext: format };
  }
  return { phase };
}

// Only show a hostname in the animated status. URLs, search terms and
// arbitrary provider messages do not belong in this live region.
function hostLabel(value: unknown) {
  if (typeof value !== "string" || value.length > 253) return;
  const labels = value.toLowerCase().split(".");
  if (
    labels.length > 1 &&
    labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
    return labels.join(".");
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

// Older answers used research events. Never render event text or packets:
// even a public search label can contain a private query or page title.
function researchEvent(event?: Obj): Activity | undefined {
  if (!event || event.reasoning || event.type || event.kind) return;
  if (event.phase) {
    if (["search", "fetch", "analyze"].includes(event.phase))
      return activity(event.phase, event.host);
    return;
  }
  const text = typeof event.text === "string" ? event.text : "";
  if (text.startsWith("Originalseite prüfen · "))
    return activity("fetch", text.slice("Originalseite prüfen · ".length));
  if (text === "Recherche gestartet" || /^Suchlauf \d+\//.test(text))
    return { phase: "search" };
  if (event.packet?.sources?.length) return { phase: "analyze" };
}

function timestamp(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isSafeInteger(ms) && ms >= 0;
}

export function timelineOf(meta: Obj) {
  const reported = Array.isArray(meta.steps) && meta.steps.length > 0;
  const rows = reported ? meta.steps : meta.events;
  const steps: Step[] = [];
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const ms = row?.ms;
      const previous = steps.at(-1);
      if (!timestamp(ms) || (previous && ms < previous.ms)) continue;
      const entry = reported
        ? isPhase(row.phase)
          ? activity(row.phase, row.host, row.ext)
          : undefined
        : researchEvent(row);
      if (!entry) continue;
      if (previous) previous.duration = ms - previous.ms;
      steps.push({ ...entry, ms });
    }
  }
  const last = steps.at(-1);
  // Legacy research offsets started with the search, not with the whole job.
  const total =
    reported && last && timestamp(meta.durationMs) && meta.durationMs >= last.ms
      ? meta.durationMs
      : undefined;
  if (last && total !== undefined) last.duration = total - last.ms;
  return { steps, total };
}

export function activityOf(meta: Obj, code = false, last?: Step): Activity {
  const reported = Array.isArray(meta.steps) && meta.steps.length > 0;
  const event =
    !reported && Array.isArray(meta.events) ? meta.events.at(-1) : undefined;
  const current = meta.phase ?? meta.current?.phase ?? meta.current;
  const step = reported ? (last ?? timelineOf(meta).steps.at(-1)) : undefined;
  const phase = isPhase(current) ? current : (step?.phase ?? event?.phase);
  // A streamed Markdown code block can start before the next status event.
  if (code && (!phase || phase === "writing" || phase === "thinking"))
    return { phase: "code" };
  if (isPhase(phase)) {
    const same = step?.phase === phase ? step : undefined;
    return activity(
      phase,
      same?.host ?? event?.host ?? meta.host,
      meta.currentExt ?? same?.ext,
    );
  }
  if (meta.edit) return { phase: "edit" };
  if (code) return { phase: "code" };
  const old = researchEvent(event);
  if (old) return old;
  if (meta.sources?.length) return { phase: "analyze" };
  return activity(
    meta.generate ? "compose" : "thinking",
    undefined,
    meta.currentExt,
  );
}

function duration(ms: number) {
  if (ms < 1000) return ms + " ms";
  if (ms < 59950)
    return (
      (Math.round(ms / 100) / 10).toString().replace(".", t(",", ".")) + " s"
    );
  const seconds = Math.round(ms / 1000);
  return (
    Math.floor(seconds / 60) +
    " min" +
    (seconds % 60 ? " " + (seconds % 60) + " s" : "")
  );
}

function label(phase: Phase) {
  switch (phase) {
    case "search":
      return t("Durchsuche das Web", "Searching the web");
    case "fetch":
      return t("Lade Webseite", "Loading page");
    case "analyze":
      return t("Werte Quellen aus", "Reviewing sources");
    case "writing":
      return t("Schreibt", "Writing");
    case "edit":
      return t("Bearbeitet Datei", "Editing file");
    case "code":
      return t("Schreibt Code", "Writing code");
    case "compose":
      return t("Verfasst Inhalt", "Composing content");
    case "build":
      return t("Baut Datei", "Building file");
    case "save":
      return t("Speichert Datei", "Saving file");
    case "preview":
      return t("Erstellt Vorschau", "Creating preview");
    default:
      return t("Denke nach", "Thinking");
  }
}

function Glyph({ phase }: Activity) {
  return (
    <svg
      className="answerActivityIcon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {phase === "thinking" ? (
        <>
          <circle cx="12" cy="12" r="9" opacity=".21" />
          <path
            className="activityOrbit"
            d="M3 12a9 9 0 0 1 9-9m9 9a9 9 0 0 1-9 9"
          />
          <circle
            className="activityCore"
            cx="12"
            cy="12"
            r="3.1"
            fill="currentColor"
            stroke="none"
          />
        </>
      ) : phase === "search" ? (
        <>
          <circle cx="10.5" cy="10.5" r="8" />
          <path d="M2.5 10.5h16M16.4 16.4 22 22" />
          <ellipse
            className="activityMeridian"
            cx="10.5"
            cy="10.5"
            rx="3.6"
            ry="8"
          />
        </>
      ) : phase === "code" ? (
        <>
          <path className="activityBracketLeft" d="m7 6-5 6 5 6" />
          <path className="activityBracketRight" d="m17 6 5 6-5 6" />
          <path className="activitySlash" d="m14 4-4 16" />
        </>
      ) : phase === "build" ? (
        <>
          <path className="activityLayer" d="m2 8 10-5 10 5-10 5z" />
          <path className="activityLayer" d="m2 12 10 5 10-5" />
          <path className="activityLayer" d="m2 16 10 5 10-5" />
        </>
      ) : phase === "save" ? (
        <>
          <path d="M3 14v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" />
          <path className="activitySave" d="M12 3v12m-5-5 5 5 5-5" />
        </>
      ) : phase === "preview" ? (
        <>
          <path d="M1.5 12Q12 -3 22.5 12Q12 27 1.5 12Z" />
          <circle className="activityCore" cx="12" cy="12" r="3" />
        </>
      ) : phase === "fetch" ? (
        <>
          <rect x="2.5" y="3.5" width="19" height="17" rx="3" />
          <path d="M2.5 8h19M6 5.7h.15M9 5.7h.15" />
          <path className="activityScan" d="M6.5 11h11" />
        </>
      ) : phase === "analyze" ? (
        <>
          <path d="M4 20.5h16" />
          <path className="activityBar" d="M6 16.5v-8" />
          <path className="activityBar" d="M12 16.5v-13" />
          <path className="activityBar" d="M18 16.5v-6" />
        </>
      ) : (
        <>
          <path d="M3.5 5h12M3.5 11h6M3.5 17h3" />
          <path
            className="activityPen"
            d="m11 16 8-8 3 3-8 8-4 1zM17.5 9.5l3 3"
          />
        </>
      )}
    </svg>
  );
}

function Detail({ phase, host, ext }: Activity) {
  const safe = activity(phase, host, ext);
  if (safe.host)
    return (
      <bdi className="answerActivityHost" title={safe.host}>
        {safe.host}
      </bdi>
    );
  if (safe.ext)
    return <span className="answerActivityExt">{safe.ext.toUpperCase()}</span>;
  return null;
}

export function AnswerActivity({ phase, host, ext }: Activity) {
  return (
    <span
      className="answerActivity"
      role="status"
      aria-atomic="true"
      data-phase={phase}
    >
      <Glyph key={phase} phase={phase} />
      <span className="answerActivityLabel" key={phase + "-label"}>
        {label(phase)}
      </span>
      <Detail phase={phase} host={host} ext={ext} />
    </span>
  );
}

export function ActivitySteps({
  steps,
  current,
}: {
  steps: Step[];
  current?: Activity;
}) {
  return (
    <>
      {steps.map((step, i) => {
        const running =
          i === steps.length - 1 &&
          current?.phase === step.phase &&
          step.duration === undefined;
        const started = t("Start nach ", "Started at ") + duration(step.ms);
        const measured = step.duration;
        return (
          <li
            key={i + "-" + step.ms + "-" + step.phase}
            data-phase={step.phase}
            aria-current={running ? "step" : undefined}
          >
            <Glyph phase={step.phase} />
            <span className="answerStepText">
              <span>{label(step.phase)}</span>
              <Detail {...step} />
            </span>
            <small title={started}>
              {measured !== undefined ? (
                <time dateTime={"PT" + measured / 1000 + "S"}>
                  {duration(measured)}
                </time>
              ) : (
                <>
                  <span className="srText">
                    {t("Start nach ", "Started at ")}
                  </span>
                  {"+" + duration(step.ms)}
                </>
              )}
            </small>
          </li>
        );
      })}
    </>
  );
}

export function AnswerProgress({
  meta,
  active,
  code = false,
}: {
  meta: Obj;
  active: boolean;
  code?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const { steps, total } = timelineOf(meta);
  if (!active && !steps.length) return null;
  const current = active ? activityOf(meta, code, steps.at(-1)) : undefined;
  const title = t("Aktivität", "Activity") + " · " + steps.length;
  return (
    <div className="answerProgress">
      <div className="answerProgressRow">
        {current && <AnswerActivity {...current} />}
        {!!steps.length && (
          <button
            type="button"
            className="answerHistoryToggle"
            aria-expanded={expanded}
            aria-label={title}
            aria-controls={id}
            aria-describedby={
              !active && total !== undefined ? id + "-total" : undefined
            }
            title={
              expanded
                ? t("Aktivität ausblenden", "Hide activity")
                : t("Aktivität anzeigen", "Show activity")
            }
            onClick={() => setExpanded(!expanded)}
          >
            {!active && (
              <>
                <Pulse aria-hidden="true" />
                {title}
              </>
            )}
            {!active && total !== undefined && (
              <span id={id + "-total"} className="answerTotal">
                {duration(total)}
              </span>
            )}
            <ChevronDown className="answerHistoryChevron" aria-hidden="true" />
          </button>
        )}
      </div>
      {!!steps.length && (
        <ol
          className="answerTimeline"
          id={id}
          aria-label={title}
          hidden={!expanded}
        >
          {expanded && <ActivitySteps steps={steps} current={current} />}
        </ol>
      )}
    </div>
  );
}

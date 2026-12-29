import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { type Obj, t } from "./api";
import "./answerActivity.css";

type Phase =
  | "thinking"
  | "search"
  | "fetch"
  | "analyze"
  | "writing"
  | "edit"
  | "code"
  | "compose"
  | "build"
  | "preview";
type Activity = { phase: Phase; host?: string };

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

export function activityOf(meta: Obj, code = false): Activity {
  const event = Array.isArray(meta.events) ? meta.events.at(-1) : undefined;
  const phase = meta.phase ?? event?.phase;
  const host = hostLabel(event?.host ?? meta.host);
  if (["compose", "build", "preview"].includes(phase)) return { phase };
  if (meta.edit || phase === "edit") return { phase: "edit" };
  if (code || phase === "code") return { phase: "code" };
  switch (phase) {
    case "search":
    case "analyze":
    case "thinking":
    case "writing":
      return { phase };
    case "fetch":
      return { phase, host };
  }
  // Old snapshots only carry the public activity label.
  const text = typeof event?.text === "string" ? event.text : "";
  if (text.startsWith("Originalseite prüfen · "))
    return { phase: "fetch", host: hostLabel(text.split(" · ")[1]) };
  if (text === "Recherche gestartet" || /^Suchlauf \d+\//.test(text))
    return { phase: "search" };
  if (event?.packet?.sources?.length || meta.sources?.length)
    return { phase: "analyze" };
  return { phase: meta.generate ? "compose" : "thinking" };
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

export function AnswerActivity({ phase, host }: Activity) {
  const target = phase === "fetch" ? hostLabel(host) : undefined;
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
      {target && (
        <bdi className="answerActivityHost" title={target}>
          {target}
        </bdi>
      )}
    </span>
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
  // Only public research events have a transcript. Thinking and writing
  // indicate state only, even if an adapter adds extra event fields.
  const events: Obj[] = Array.isArray(meta.events)
    ? meta.events.filter(
        (e) =>
          typeof e?.text === "string" &&
          Number.isFinite(e.ms) &&
          (["search", "fetch", "analyze"].includes(e.phase) ||
            (!e.phase && !e.type && !e.kind && !e.reasoning)),
      )
    : [];
  if (!active && !events.length) return null;
  const title = t("Aktivität", "Activity") + " · " + events.length;
  return (
    <div className="answerProgress">
      <div className="answerProgressRow">
        {active && <AnswerActivity {...activityOf(meta, code)} />}
        {!!events.length && (
          <button
            type="button"
            className="answerHistoryToggle"
            aria-expanded={expanded}
            aria-label={title}
            aria-controls={id}
            onClick={() => setExpanded(!expanded)}
          >
            {!active && title}
            <ChevronDown aria-hidden="true" />
          </button>
        )}
      </div>
      {!!events.length && (
        <ol className="answerTimeline" id={id} hidden={!expanded}>
          {expanded &&
            events.map((ev, i) => (
              <li key={i}>
                <span>{ev.text}</span>
                <small>{ev.ms} ms</small>
              </li>
            ))}
        </ol>
      )}
    </div>
  );
}

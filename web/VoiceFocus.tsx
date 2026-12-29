import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowDown, ArrowUpRight, Captions, History, Info } from "lucide-react";
import { type Msg, type Obj, type Ref, t } from "./api";
import { lineage, useHub } from "./state";
import { readableSpeech } from "./audioGate";
import { officeSelection } from "./officeSelection";
import Playback from "./Playback";

// Session-local pointers only. Re-resolve text against the authorized branch
// every time. No transcript cache or separate clipboard/history storage.
export type VoiceTurn = { id: string; heard?: number };
type Props = {
  orb: ReactNode;
  mode: string;
  state: string;
  active?: string;
  history: VoiceTurn[];
  manual: boolean;
  muted: boolean;
  speaker: boolean;
  paused: boolean;
  preview: boolean;
  interrupted: boolean;
  attachments: Ref[];
  caption: string;
  speaking: boolean;
  input: "idle" | "recording" | "partial" | "recognizing";
  jump: (id: string) => void;
};

export function conversation(turns: VoiceTurn[], path: Msg[], user: string) {
  const messages = new Map(path.map((m) => [m.id, m]));
  return turns.slice(-30).flatMap(({ id, heard }) => {
    const answer = messages.get(id);
    const question = answer?.parent && messages.get(answer.parent);
    if (
      !answer ||
      !question ||
      answer.state === "restricted" ||
      question.state === "restricted" ||
      answer.role !== "assistant" ||
      question.role !== "user" ||
      answer.owner !== user ||
      question.owner !== user ||
      question.chat !== answer.chat
    )
      return [];
    const meta = answer.meta;
    const file = !!(
      meta.edit ||
      meta.generated ||
      meta.generate ||
      meta.outputs?.length
    );
    const text = file ? "" : readableSpeech(answer.text);
    return [{ answer, question, text, file, heard: heard ?? meta.heard }];
  });
}

function Context({ p }: { p: Props }) {
  const h = useHub();
  const model = h.catalog.models.find((m) => m.id === h.model);
  const { stt, tts } = h.catalog.services;
  const source = (name: string, svc?: Obj) =>
    svc && (
      <div>
        <dt>{name}</dt>
        <dd>
          {svc.provider || svc.name} · {svc.exact || svc.model} ·{" "}
          {svc.external ? t("Extern", "External") : t("Intern", "Internal")}
        </dd>
      </div>
    );
  const [target, setTarget] = useState<string>();
  useLayoutEffect(() => {
    setTarget(officeSelection(h.doc)?.anchor);
  }, [h.doc]);
  const files = p.attachments.filter((f) => f.id && f.rev);
  return (
    <dl className="focusContext">
      {p.mode === "talk" && source(t("Chatmodell", "Chat model"), model)}
      {p.mode !== "read" && source(t("Spracherkennung", "Transcription"), stt)}
      {p.mode !== "dictate" &&
        p.speaker &&
        source(t("Sprachausgabe", "Speech synthesis"), tts)}
      {p.mode !== "read" && (
        <div>
          <dt>{t("Aufnahme", "Capture")}</dt>
          <dd>
            {p.manual
              ? t("Sprechtaste", "Push to talk")
              : t("Freisprechen", "Hands-free")}{" "}
            ·{" "}
            {p.preview
              ? t("Teilaufnahmen aktiv", "Interim transcripts on")
              : t("Nur fertige Sätze", "Final utterances only")}
          </dd>
        </div>
      )}
      {p.mode === "talk" && (
        <>
          <div>
            <dt>{t("Gespräch", "Conversation")}</dt>
            <dd>
              {h.temp
                ? t("Temporär", "Temporary")
                : h.chat?.name || t("Neuer Chat", "New chat")}
              {h.local && " · " + t("Nur lokal", "Local only")}
            </dd>
          </div>
          {h.project && (
            <div>
              <dt>{t("Projekt", "Project")}</dt>
              <dd>{h.project.name}</dd>
            </div>
          )}
          {h.doc && (
            <div>
              <dt>{t("Geöffnet", "Open")}</dt>
              <dd>
                {h.doc.name} · v{h.doc.rev}
                {target && " · " + target}
              </dd>
            </div>
          )}
          {files.length > 0 && (
            <div>
              <dt>{t("Anhänge", "Attachments")}</dt>
              <dd>{files.map((f) => f.name + " · v" + f.rev).join(", ")}</dd>
            </div>
          )}
        </>
      )}
    </dl>
  );
}

function detail(p: Props) {
  if (p.state === "connect")
    return p.mode === "read"
      ? t("Vorlesen", "Read aloud")
      : t("Warte auf Mikrofon", "Waiting for microphone");
  if (p.input === "partial") return t("Du · vorläufig", "You · interim");
  if (p.input === "recording") return t("Du sprichst", "You’re speaking");
  if (p.input === "recognizing") return t("Erkenne Sprache …", "Transcribing…");
  if (p.paused) return t("Wiedergabe pausiert", "Playback paused");
  if (p.state === "speak")
    return p.muted
      ? t("Antwort · Mikrofon aus", "Reply · mic off")
      : t("Antwort", "Reply");
  if (p.state === "process")
    return p.speaking
      ? t("Antwort entsteht", "Reply in progress")
      : t("Du", "You");
  if (p.muted) return t("Mikrofon aus", "Microphone off");
  if (p.caption)
    return p.speaking ? t("Antwort · Text", "Reply · text") : t("Du", "You");
  return p.manual
    ? t("Sprechtaste bereit", "Push to talk ready")
    : t("Mikrofon aktiv", "Microphone on");
}

export default function VoiceFocus(p: Props) {
  const prefix = useId();
  const h = useHub();
  const [view, setView] = useState<"live" | "history" | "context">("live");
  const [hold, stay] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLParagraphElement>(null);
  const model = h.catalog.models.find((m) => m.id === h.model);
  const messages = h.chat?.messages || [];
  const path = lineage(
    messages,
    h.leaf || h.chat?.meta.leaf || messages.at(-1)?.id,
  );
  const turns =
    view === "history" ? conversation(p.history, path, h.user.id) : [];
  const label = detail(p);
  const live = view === "live";
  const interrupted = p.interrupted && p.mode === "talk";
  const progress = turns.at(-1)?.answer.seq;
  const follow = () => {
    const el = area.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  useLayoutEffect(() => {
    if (!hold && view === "history") follow();
    if (live && caption.current) {
      caption.current.scrollTop =
        p.state === "speak" ? 0 : caption.current.scrollHeight;
    }
  }, [p.caption, p.state, view, progress, turns.length, hold]);
  const select = (x: typeof view) => {
    stay(false);
    setView(x);
  };
  const placeholder =
    p.state === "connect"
      ? p.mode === "read"
        ? t("Vorlesen wird vorbereitet …", "Preparing speech…")
        : t(
            "Falls der Browser fragt, erlaube den Mikrofonzugriff.",
            "Allow microphone access if your browser asks.",
          )
      : p.state === "process"
        ? t("Einen Moment …", "One moment…")
        : p.input === "recording"
          ? t("Ich höre zu.", "Listening.")
          : p.input === "recognizing"
            ? t("Einen Moment …", "One moment…")
            : p.muted
              ? t("Dein Mikrofon ist ausgeschaltet.", "Your microphone is off.")
              : p.manual
                ? t(
                    "Halte die Sprechtaste gedrückt.",
                    "Press and hold to talk.",
                  )
                : p.mode === "read"
                  ? t("Vorlesen wird vorbereitet …", "Preparing speech…")
                  : p.mode === "dictate"
                    ? t("Sprich deinen Text.", "Dictate your message.")
                    : t("Du kannst jetzt sprechen.", "You can speak now.");
  return (
    <section className="focusConversation">
      <div className="focusTabs" role="group" aria-label={t("Ansicht", "View")}>
        <button
          type="button"
          aria-pressed={live}
          onClick={() => select("live")}
        >
          <Captions />
          {t("Untertitel", "Captions")}
        </button>
        {p.mode === "talk" && (
          <button
            type="button"
            aria-pressed={view === "history"}
            onClick={() => select("history")}
          >
            <History />
            {t("Verlauf", "History")}
          </button>
        )}
        <button
          type="button"
          aria-pressed={view === "context"}
          onClick={() => select("context")}
        >
          <Info />
          {t("Kontext", "Context")}
        </button>
      </div>
      <div className="focusBody">
        <div
          className="focusScroll"
          tabIndex={0}
          role="region"
          aria-label={
            live
              ? t("Aktueller Untertitel", "Current caption")
              : view === "history"
                ? t("Gesprächsverlauf", "Conversation history")
                : t("Aktiver Kontext", "Active context")
          }
          ref={area}
          key={view}
          onScroll={(e) => {
            if (view !== "history") return;
            const el = e.currentTarget;
            stay(el.scrollHeight - el.scrollTop - el.clientHeight > 32);
          }}
        >
          {live ? (
            <div className="focusStage">
              {p.orb}
              <div className="focusWho">{label}</div>
              <p
                dir="auto"
                className="voiceCaption"
                ref={caption}
                aria-live="off"
              >
                {p.caption || placeholder}
              </p>
              {interrupted && (
                <button
                  className="focusInterrupted"
                  type="button"
                  onClick={() => select("history")}
                >
                  {t("Wiedergabe unterbrochen", "Playback interrupted")}{" "}
                  <ArrowUpRight />
                </button>
              )}
            </div>
          ) : view === "context" ? (
            <Context p={p} />
          ) : (
            <>
              <p className="focusNote">
                {turns.length
                  ? t(
                      "Bis zu 30 Beiträge dieses Sprachgesprächs. Öffne eine Nachricht für den vollständigen Text.",
                      "Up to 30 turns from this voice session. Open a message for its full text.",
                    )
                  : t(
                      "Hier erscheinen die Beiträge dieses Sprachgesprächs.",
                      "Your voice turns will appear here.",
                    )}
              </p>
              {turns.map(({ question: q, answer: m, text, file, heard }, i) => {
                const cut =
                  heard != null && Number.isFinite(heard) && heard >= 0;
                const active = m.id === p.active;
                const body = file
                  ? t(
                      "Dateiauftrag im Chat ansehen",
                      "See file request in chat",
                    )
                  : text ||
                    (active
                      ? t("Antwort entsteht …", "Reply in progress…")
                      : t("Im Chat ansehen", "View in chat"));
                return (
                  <div key={m.id} className="focusTurn" data-active={active}>
                    <button
                      type="button"
                      className="focusQuestion"
                      aria-describedby={prefix + "-q" + i}
                      aria-label={
                        t("Frage im Chat öffnen", "Open question in chat") +
                        " · " +
                        (i + 1)
                      }
                      onClick={() => p.jump(q.id)}
                    >
                      <span>{t("Du", "You")}</span>
                      <p id={prefix + "-q" + i} dir="auto">
                        {q.text}
                      </p>
                      <ArrowUpRight />
                    </button>
                    <button
                      type="button"
                      className="focusAnswer"
                      aria-describedby={prefix + "-a" + i}
                      aria-label={
                        t("Antwort im Chat öffnen", "Open answer in chat") +
                        " · " +
                        (i + 1)
                      }
                      onClick={() => p.jump(m.id)}
                    >
                      <span>{t("Antwort", "Reply")}</span>
                      <p id={prefix + "-a" + i} dir="auto">
                        {body}
                      </p>
                      <ArrowUpRight />
                    </button>
                    {!file && cut && (
                      <Playback m={{ ...m, meta: { ...m.meta, heard } }} />
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
        {view === "history" && hold && (
          <button
            className="focusLatest"
            type="button"
            onClick={() => {
              stay(false);
              follow();
            }}
          >
            <ArrowDown />
            {t("Zum neuesten Beitrag", "Latest turn")}
          </button>
        )}
      </div>
      <div className="focusFoot">
        <span>
          {p.mode === "talk"
            ? model?.name
            : p.mode === "read"
              ? t("Vorlesen", "Read aloud")
              : t("Diktat", "Dictation")}
        </span>
        {h.local && <span>{t("Nur lokal", "Local only")}</span>}
        {p.mode === "talk" && h.doc && <span>{h.doc.name}</span>}
        {p.mode !== "read" && (
          <span>
            {p.muted
              ? t("Mikrofon aus", "Mic off")
              : p.manual
                ? t("Sprechtaste", "Push to talk")
                : t("Freisprechen", "Hands-free")}
          </span>
        )}
      </div>
    </section>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  PhoneOff,
  Square,
  X,
} from "lucide-react";
import {
  call,
  invalidate,
  notify as flash,
  t,
  url,
  type Obj,
  type Ref,
} from "./api";
import { useHub, type Hub } from "./state";
import { Issue, Icon } from "./ui";
import { VoiceActivity } from "./audioGate";
import VoiceOrb from "./VoiceOrb";
import { MicrophoneLimit } from "./voiceSafety";
import { VoiceTimeout, stoppedNotice } from "./VoiceTimeout";
import { Recording, RealtimeOutput } from "./realtimeAudio";
import {
  captureContext,
  connectMicrophone,
  MissingMicrophone,
  captureFrame,
  captureRate,
} from "./microphone";
import "./voice.css";
import "./realtime.css";

type Props = { attachments: Ref[]; parent?: string; close: () => void };
type Turn = {
  socket: WebSocket;
  recording: Recording;
  enabled: boolean;
  cancelled: boolean;
  acked: boolean;
  playback: boolean;
  silent: boolean;
  output: RealtimeOutput;
};
type Session = {
  controller: AbortController;
  context: AudioContext;
  scope: Obj;
  approval: string;
  manual: boolean;
  held: boolean;
  paused: boolean;
  speaker: boolean;
  retrieving: boolean;
  limited?: boolean;
  plan?: Obj;
  stream?: MediaStream;
  node?: AudioWorkletNode;
  vad?: VoiceActivity;
  turn?: Turn;
  speech?: Recording;
  pending?: Recording;
  interval?: number;
  limit?: MicrophoneLimit;
};
type Phase = "idle" | "connect" | "listen" | "capture" | "reply" | "play";
const states: Record<Phase, () => string> = {
  idle: () => t("Bereit", "Ready"),
  connect: () => t("Verbinden …", "Connecting …"),
  listen: () => t("Höre zu", "Listening"),
  capture: () => t("Du sprichst", "You’re speaking"),
  reply: () => t("Antwort folgt …", "Waiting for reply …"),
  play: () => t("Chatbob spricht", "Chatbob is speaking"),
};

function request(h: Hub, props: Props) {
  const sv = h.catalog.services.realtime;
  const refs = props.attachments.length
    ? props.attachments
    : h.doc
      ? [h.doc]
      : [];
  return {
    chat: h.cid,
    parent: props.parent,
    project: h.chat?.project || h.project?.id,
    assistant: h.assistant?.id,
    assistantRevision: h.assistant?.rev,
    assistantRelease: h.assistant?.releaseId,
    collection: h.collection?.id,
    collectionRevision: h.collection?.rev,
    temporary: h.temp,
    local: h.local,
    files: refs.map(({ id, rev, anchor }) => ({
      id,
      rev,
      anchor: anchor || "",
    })),
    connection: sv.connection,
    connectionRev: sv.rev,
    model: sv.model,
    transcriptionModel: sv.transcriptionModel,
    voice: sv.voice,
    language: h.user.prefs.speechLang || "auto",
  };
}

function consent(plan: Obj) {
  const {
    provider,
    connection,
    connectionRev,
    target,
    external,
    local,
    temporary,
    model,
    transcriptionModel,
    voice,
    language,
    unitPrice,
    context,
    policyRevision,
  } = plan;
  return JSON.stringify([
    provider,
    connection,
    connectionRev,
    target,
    external,
    local,
    temporary,
    model,
    transcriptionModel,
    voice,
    language,
    unitPrice,
    context,
    policyRevision,
  ]);
}
function explain(error: unknown) {
  return (
    (error as Error).message ||
    t("Echtzeitgespräch unterbrochen.", "Realtime conversation interrupted.")
  );
}
function enableInput(s: Session) {
  const available =
    !!s.limit?.active && !s.paused && !s.limited && (!s.manual || s.held);
  s.stream?.getAudioTracks().forEach((track) => {
    track.enabled = available;
  });
}
const preview = (scope: Obj, ctrl: AbortController) =>
  call<Obj>("voice/realtime/plan", "POST", scope, ctrl.signal).then(
    (plan) => ({ ...plan, validUntil: performance.now() + 165000 }) as Obj,
  );

export default function Realtime(props: Props) {
  const h = useHub(),
    prefs = h.user.prefs;
  const initial = useRef<Obj>(request(h, props)),
    session = useRef<Session | undefined>(undefined),
    latest = useRef({ h, props });
  const volume = useRef(0);
  const meter = useRef<HTMLSpanElement>(null),
    transcript = useRef<HTMLDivElement>(null);
  const [plan, show] = useState<Obj>(),
    [error, fail] = useState(""),
    [phase, status] = useState<Phase>("idle");
  const [question, ask] = useState<Obj>(),
    [answer, respond] = useState<Obj>();
  const [push, manual] = useState(!!prefs.push),
    [paused, pause] = useState(false),
    [speaker, sound] = useState(true);
  const [note, notify] = useState(""),
    [retry, reload] = useState(0),
    [fallback, offerDefault] = useState(false);
  const [seconds, warn] = useState(0);
  const once = useRef(false);
  const service = JSON.stringify(h.catalog.services.realtime);
  latest.current = { h, props };
  const live = (s: Session) =>
    session.current === s &&
    !s.controller.signal.aborted &&
    !document.hidden &&
    !!s.limit?.active;
  function release() {
    const s = session.current;
    if (!s) return;
    session.current = undefined;
    s.limit?.stop();
    s.controller.abort();
    clearInterval(s.interval);
    if (s.node) {
      s.node.port.onmessage = null;
      s.node.port.close();
      s.node.disconnect();
    }
    s.stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    const turn = s.turn;
    if (turn) {
      turn.output.stop();
      const ws = turn.socket;
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      if (ws.readyState === WebSocket.OPEN && !turn.cancelled && !turn.acked)
        ws.send("cancel:" + turn.output.elapsed);
      ws.close();
      void invalidate("chats", "items");
    }
    s.context.onstatechange = null;
    if (s.context.state !== "closed") void s.context.close().catch(() => {});
  }
  function close() {
    release();
    latest.current.props.close();
  }
  function lost(s: Session, error: unknown) {
    if (session.current !== s) return;
    release();
    status("idle");
    show(undefined);
    offerDefault(error instanceof MissingMicrophone);
    fail(explain(error));
  }
  useLayoutEffect(() => {
    function visibility() {
      if (document.hidden) close();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("bob:hangup", close);
    window.addEventListener("bob:voice-mode", close);
    window.addEventListener("bob:read", close);
    window.addEventListener("pagehide", close);
    window.addEventListener("offline", close);
    window.addEventListener("blur", abortPress);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("bob:hangup", close);
      window.removeEventListener("bob:voice-mode", close);
      window.removeEventListener("bob:read", close);
      window.removeEventListener("pagehide", close);
      window.removeEventListener("offline", close);
      window.removeEventListener("blur", abortPress);
      release();
    };
  }, []);
  const { files, assistant, project, collection, temporary, local } = request(
    h,
    props,
  );
  const selected = JSON.stringify([
    files,
    assistant,
    h.assistant?.rev,
    h.assistant?.releaseId,
    project,
    collection,
    h.collection?.rev,
    temporary,
    local,
  ]);
  const original = useRef({ service, user: h.user.id, page: h.page, selected });
  useLayoutEffect(() => {
    const expected = session.current?.scope || initial.current;
    const bound = original.current;
    if (
      h.cid !== expected.chat ||
      !h.can("chat") ||
      !h.can("voice") ||
      (h.chat && props.parent !== expected.parent) ||
      bound.selected !== selected ||
      service !== bound.service ||
      bound.user !== h.user.id ||
      h.page !== bound.page ||
      h.dialog ||
      document.querySelector(".chatPane[hidden]")
    )
      close();
    else if (
      session.current &&
      h.local &&
      h.catalog.services.realtime.external
    ) {
      lost(
        session.current,
        Error(
          t(
            "Nur lokal · Externe Sprachdienste sind gesperrt.",
            "Local only · External speech services are blocked.",
          ),
        ),
      );
    }
  });
  useEffect(() => {
    const ctrl = new AbortController();
    show(undefined);
    fail("");
    offerDefault(false);
    const useDefault = once.current;
    once.current = false;
    void preview(initial.current, ctrl)
      .then((data) => {
        if (ctrl.signal.aborted || document.hidden) return;
        show(data);
        return start(data, useDefault);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(explain(e));
      });
    return () => ctrl.abort();
  }, [retry]);
  useLayoutEffect(() => {
    const box = transcript.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [question, answer]);

  function flush(s: Session) {
    const turn = s.turn;
    if (
      !s.paused &&
      turn?.enabled &&
      !turn.cancelled &&
      turn.socket.readyState === WebSocket.OPEN
    ) {
      turn.recording.flush(turn.socket);
    }
  }
  function played(s: Session, turn: Turn) {
    if (
      !live(s) ||
      s.turn !== turn ||
      turn.acked ||
      turn.cancelled ||
      !turn.playback ||
      turn.output.playing
    )
      return;
    turn.acked = true;
    if (turn.socket.readyState === WebSocket.OPEN)
      turn.socket.send("played:" + turn.output.elapsed);
  }
  function interrupt(s: Session) {
    const turn = s.turn;
    if (!turn || turn.acked || turn.cancelled) return;
    turn.cancelled = true;
    turn.output.stop();
    if (turn.socket.readyState === WebSocket.OPEN)
      turn.socket.send("cancel:" + turn.output.elapsed);
    else if (turn.socket.readyState === WebSocket.CONNECTING) {
      s.turn = undefined;
      turn.socket.close();
    }
  }
  function cancelSpeech(s: Session) {
    s.limited = false;
    s.held = false;
    enableInput(s);
    s.vad?.reset();
    s.speech = s.pending = undefined;
    interrupt(s);
    status("listen");
  }
  function receive(s: Session, turn: Turn, data: string | ArrayBuffer) {
    if (!live(s) || s.turn !== turn) return;
    if (data instanceof ArrayBuffer) {
      if (!turn.cancelled && !turn.silent && s.speaker) {
        try {
          turn.output.append(data);
          status("play");
        } catch {
          turn.output.stop();
          turn.silent = true;
          s.speaker = false;
          sound(false);
          notify(
            t(
              "Ton nicht verfügbar. Das Gespräch läuft als Text weiter.",
              "Audio unavailable. The transcript will continue.",
            ),
          );
        }
      }
      return;
    }
    const event = JSON.parse(data);
    if (event.type === "error") throw Error(event.detail);
    if (event.type === "done") {
      s.turn = undefined;
      s.limited = false;
      enableInput(s);
      turn.output.stop();
      if (event.chat && event.answer) {
        s.scope = { ...s.scope, chat: event.chat, parent: event.answer };
        initial.current = s.scope;
        latest.current.h.started(event.chat, event.answer);
      }
      if (s.pending) pump(s);
      else status("listen");
      return;
    }
    if (turn.cancelled) return;
    if (event.type === "ready") {
      turn.enabled = true;
      flush(s);
    }
    if (event.type === "question") {
      if (event.final && event.text?.trim()) s.limit?.activity();
      ask(event);
    }
    if (event.type === "answer") respond(event);
    if (event.type === "playback") {
      turn.playback = true;
      played(s, turn);
    }
  }

  // Refresh the one-use permit while keeping the previous turn's destination,
  // file versions and disclosure fixed. No media leaves the browser on preview.
  async function refresh(s: Session) {
    if (s.retrieving || s.turn) return;
    s.retrieving = true;
    try {
      const fresh = await preview(s.scope, s.controller);
      if (!live(s)) return;
      if (consent(fresh) !== s.approval)
        throw Error(
          t(
            "Ziel oder Kontext hat sich geändert. Bitte erneut prüfen.",
            "The target or context changed. Please review again.",
          ),
        );
      s.plan = fresh;
      show(fresh);
    } catch (e) {
      lost(s, e);
    } finally {
      s.retrieving = false;
    }
    if (live(s)) pump(s);
  }
  function pump(s: Session) {
    if (
      !live(s) ||
      s.paused ||
      s.turn ||
      !s.pending ||
      s.retrieving ||
      (s.manual && s.pending.frames < 8)
    )
      return;
    if (!s.plan || performance.now() >= s.plan.validUntil) {
      void refresh(s);
      return;
    }
    const ticket = s.plan.ticket;
    const socket = new WebSocket(url("voice/realtime").replace(/^http/, "ws"));
    const turn: Turn = {
      socket,
      recording: s.pending,
      enabled: false,
      cancelled: false,
      acked: false,
      playback: false,
      silent: !s.speaker,
      output: new RealtimeOutput(s.context, () => played(s, turn)),
    };
    s.plan = undefined;
    s.pending = undefined;
    s.turn = turn;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      if (live(s) && s.turn === turn && !turn.cancelled) socket.send(ticket);
      else socket.close();
    };
    socket.onmessage = (event) => {
      try {
        receive(s, turn, event.data);
      } catch (e) {
        lost(s, e);
      }
    };
    socket.onclose = socket.onerror = () => {
      if (live(s) && s.turn === turn)
        lost(
          s,
          Error(
            t(
              "Echtzeitverbindung beendet. Anmeldung und Dienst prüfen.",
              "Realtime connection closed. Check the service and your sign-in.",
            ),
          ),
        );
    };
  }
  function frame(s: Session, samples: Float32Array) {
    if (!live(s) || !s.vad || s.paused || s.limited) return;
    const event = s.vad.step(
      samples,
      s.manual,
      s.held,
      !!s.turn?.output.playing,
    );
    volume.current = Math.min(1, event.rms * 8);
    if (meter.current)
      meter.current.style.transform =
        "scaleX(" + Math.min(1, 0.03 + event.rms * 6) + ")";
    if (s.manual && !s.held && s.speech && !event.complete) {
      cancelSpeech(s);
      return;
    }
    if (event.started) {
      s.limit?.onset();
      interrupt(s);
      ask(undefined);
      respond(undefined);
      notify("");
      status("capture");
      const clip = (s.speech = s.pending = new Recording());
      for (const sample of event.started) clip.append(sample);
    } else if (s.speech && (!s.manual || s.held)) s.speech.append(samples);
    if (!s.speech) return;
    if (s.pending) pump(s);
    if (event.complete || s.speech.complete) {
      if (event.tooLong || s.speech.complete) {
        notify(
          t(
            "50 Sekunden erreicht. Bitte erst nach der Antwort weitersprechen.",
            "50 seconds reached. Please wait for the answer.",
          ),
        );
        s.vad.reset();
        s.held = false;
        s.limited = true;
        enableInput(s);
      }
      s.speech.complete = true;
      s.speech = undefined;
      status("reply");
    }
    flush(s);
  }
  async function start(plan: Obj, useDefault: boolean) {
    if (session.current || document.hidden) return;
    const context = captureContext();
    const s: Session = {
      context,
      scope: initial.current,
      controller: new AbortController(),
      approval: consent(plan),
      manual: push,
      held: false,
      paused: false,
      speaker,
      retrieving: false,
      plan,
    };
    session.current = s;
    s.limit = new MicrophoneLimit(
      warn,
      () => {
        if (session.current !== s) return;
        close();
        flash(stoppedNotice());
      },
      () => !!s.turn?.output.playing,
    );
    fail("");
    ask(undefined);
    respond(undefined);
    notify("");
    pause(false);
    status("connect");
    try {
      const stream = await connectMicrophone(
        context,
        h.user.id,
        useDefault,
        () => live(s),
        (e) => lost(s, e),
      );
      if (!stream) return;
      if (!live(s)) {
        stream.getTracks().forEach((x) => x.stop());
        return;
      }
      s.stream = stream;
      s.limit.activity();
      const track = stream.getAudioTracks()[0];
      if (!s.manual && !track.getSettings?.().echoCancellation) {
        s.manual = true;
        manual(true);
        notify(
          t(
            "Echounterdrückung fehlt. Zum Sprechen die Taste halten.",
            "Echo cancellation unavailable. Hold the button to speak.",
          ),
        );
      }
      enableInput(s);
      const source = context.createMediaStreamSource(stream),
        worklet = new AudioWorkletNode(context, "chatbob-capture");
      s.node = worklet;
      s.vad = new VoiceActivity(
        captureRate(context.sampleRate),
        Math.min(0.12, Math.max(0.005, Number(prefs.threshold) || 0.028)),
        Math.min(2200, Math.max(250, Number(prefs.silence) || 750)),
        false,
      );
      worklet.port.onmessage = (e) => {
        try {
          frame(s, captureFrame(e.data, context.sampleRate));
        } catch (e) {
          lost(s, e);
        }
      };
      worklet.onprocessorerror = () =>
        lost(s, Error(t("Aufnahme angehalten.", "Audio capture stopped.")));
      source.connect(worklet);
      worklet.connect(context.destination);
      s.interval = window.setInterval(() => {
        if (live(s) && !s.turn) void refresh(s);
      }, 30000);
      status("listen");
    } catch (e) {
      lost(s, e);
    }
  }
  function press(held: boolean) {
    const s = session.current;
    if (!s || !s.manual || s.paused || s.limited || s.held === held) return;
    if (held) {
      if (!s.limit?.activity()) return;
      interrupt(s);
    }
    s.held = held;
    enableInput(s);
  }
  function abortPress() {
    const s = session.current;
    if (s?.held) cancelSpeech(s);
  }
  function mute() {
    const s = session.current;
    if (!s || !s.limit?.activity()) return;
    s.paused = !s.paused;
    pause(s.paused);
    s.held = false;
    // A completed sentence may still be queued behind the previous answer
    // or a new permit. Muting must discard it before a delayed ready event.
    if (s.paused && (s.speech || s.pending || (s.turn && !s.turn.enabled)))
      cancelSpeech(s);
    s.vad?.reset();
    volume.current = 0;
    if (meter.current) meter.current.style.transform = "scaleX(0.03)";
    enableInput(s);
  }
  function toggleSpeaker() {
    const s = session.current;
    if (s) {
      s.speaker = !speaker;
      if (!s.speaker && s.turn) {
        s.turn.silent = true;
        s.turn.output.stop();
        played(s, s.turn);
        if (!s.speech) status("reply");
      }
    }
    sound(!speaker);
  }

  return (
    <section
      className="directVoice voiceBox"
      aria-label={t("Echtzeitgespräch", "Realtime conversation")}
    >
      {error ? (
        <div className="row wrap">
          <Issue
            error={error}
            retry={fallback ? undefined : () => reload((n) => n + 1)}
          />
          <Icon label={t("Schließen", "Close")} onClick={close}>
            <X />
          </Icon>
          {fallback && (
            <button
              className="defaultMic"
              type="button"
              onClick={() => {
                once.current = true;
                reload((n) => n + 1);
              }}
            >
              {t(
                "Einmal mit Standardmikrofon starten",
                "Use default microphone once",
              )}
            </button>
          )}
        </div>
      ) : !plan || phase === "idle" ? (
        <div className="row">
          <strong className="grow" role="status">
            {states.connect()}
          </strong>
          <Icon label={t("Auflegen", "Hang up")} onClick={close}>
            <PhoneOff />
          </Icon>
        </div>
      ) : (
        <>
          <div className="directStage">
            <div className="directState" role="status">
              <VoiceOrb
                state={
                  paused
                    ? "muted"
                    : phase === "play"
                      ? "speak"
                      : phase === "reply"
                        ? "process"
                        : phase === "capture"
                          ? "listen"
                          : phase
                }
                level={() =>
                  phase === "capture" || phase === "listen" ? volume.current : 0
                }
              />
              {paused
                ? t("Mikrofon stumm", "Microphone muted")
                : states[phase]()}
            </div>
            <small className="directTarget" title={plan.target}>
              {plan.external ? t("Extern", "External") : t("Lokal", "Local")} ·{" "}
              {plan.model} · {plan.provider}
              {plan.unitPrice != null
                ? " · " + plan.unitPrice + " €/" + t("Beitrag", "turn")
                : ""}
            </small>
            <div aria-hidden className="directLevel">
              <span ref={meter} hidden={paused} />
            </div>
            {phase === "connect" && (
              <small>
                {t(
                  "Falls der Browser fragt, erlaube den Mikrofonzugriff.",
                  "Allow microphone access if your browser asks.",
                )}
              </small>
            )}
            <div className="directTranscript" ref={transcript} aria-live="off">
              {question && (
                <div data-final={question.final}>
                  <small>
                    {question.final
                      ? t("Du", "You")
                      : t("Du · vorläufig", "You · interim")}
                  </small>
                  <p>{question.text}</p>
                </div>
              )}
              {answer && (
                <div data-final={answer.final}>
                  <small>Chatbob</small>
                  <p>{answer.text}</p>
                </div>
              )}
            </div>
            {note && <small>{note}</small>}
            {plan.warnings?.map((warning: Obj, i: number) => (
              <small key={i} className="directWarning">
                {t("Kontingent bald erreicht", "Quota nearly reached")} ·{" "}
                {warning.limit} · {warning.key}
              </small>
            ))}
          </div>
          <VoiceTimeout seconds={seconds} limit={session.current?.limit} />
          <div className="directActions">
            {push && (
              <button
                className="directHold"
                disabled={paused || phase === "connect"}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  press(true);
                }}
                onPointerUp={() => press(false)}
                onLostPointerCapture={abortPress}
                onPointerCancel={abortPress}
                onBlur={abortPress}
                onKeyDown={(e) => {
                  if ([" ", "Enter"].includes(e.key)) {
                    e.preventDefault();
                    if (!e.repeat) press(true);
                  }
                }}
                onKeyUp={(e) => {
                  if ([" ", "Enter"].includes(e.key)) {
                    e.preventDefault();
                    press(false);
                  }
                }}
              >
                <Mic />
                {t("Gedrückt halten", "Hold to talk")}
              </button>
            )}
            <div>
              <Icon
                label={
                  paused
                    ? t("Mikrofon einschalten", "Unmute microphone")
                    : t("Mikrofon stumm", "Mute microphone")
                }
                disabled={phase === "connect"}
                onClick={mute}
              >
                {paused ? <MicOff /> : <Mic />}
              </Icon>
              <Icon
                label={
                  speaker
                    ? t("Ton ausschalten", "Mute speaker")
                    : t("Ton einschalten", "Unmute speaker")
                }
                onClick={toggleSpeaker}
              >
                {speaker ? <Volume2 /> : <VolumeX />}
              </Icon>
              <Icon
                label={t("Beitrag abbrechen", "Cancel turn")}
                disabled={!["reply", "play", "capture"].includes(phase)}
                onClick={() => {
                  const s = session.current;
                  if (s) cancelSpeech(s);
                }}
              >
                <Square />
              </Icon>
              <button className="directHangup" onClick={close}>
                <PhoneOff />
                {t("Auflegen", "Hang up")}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

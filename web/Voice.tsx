import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  PhoneOff,
  Pause,
  Play,
  Square,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import {
  AudioGate,
  VoiceActivity,
  readableSpeech,
  speechBoundary,
} from "./audioGate";
import { t, call, type Obj, type Msg, type Ref, notify } from "./api";
import { voiceCommand, visibleFile } from "./voiceCommands";
import { type Hub, useHub } from "./state";
import { Icon, Issue, Modal } from "./ui";
import {
  captureContext,
  captureRate,
  captureFrame,
  connectMicrophone,
  MissingMicrophone,
} from "./microphone";
import { officeSelection } from "./officeSelection";
import VoiceFocus, { type VoiceTurn } from "./VoiceFocus";
import VoiceOrb, { speechEnvelope } from "./VoiceOrb";
import { MicrophoneLimit } from "./voiceSafety";
import { VoiceTimeout, stoppedNotice } from "./VoiceTimeout";
import "./voice.css";

export function wav(chunks: Float32Array[], rate: number) {
  const n = chunks.reduce((a, b) => a + b.length, 0);
  const out = new ArrayBuffer(44 + 2 * n),
    view = new DataView(out);
  function str(at: number, s: string) {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i));
  }
  str(0, "RIFF");
  view.setUint32(4, 36 + 2 * n, true);
  str(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, 2 * rate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, 2 * n, true);
  let i = 44;
  for (const block of chunks)
    for (const sample of block) {
      view.setInt16(i, Math.max(-1, Math.min(1, sample)) * 32767, true);
      i += 2;
    }
  return new Blob([out], { type: "audio/wav" });
}
type Props = {
  attachments?: Ref[];
  mode: string;
  setMode: (s: string) => void;
  text: string;
  change: (s: string) => void;
  busy: boolean;
  answer?: Msg;
  pending: boolean;
  editTarget: (value: string) => Ref | undefined;
  speak: (s: string) => Promise<void>;
  stop: () => void;
};
type Source = { kind: "chat" | "project" | "file"; id: string; rev?: number };
type Turn = {
  id?: string;
  refs: Source[];
  sent: string;
  heard: number;
  done: boolean;
  queued: number;
  marked: boolean;
};
type Session = {
  mode: string;
  target: string;
  speaker: boolean;
  muted: boolean;
  held: boolean;
  manual: boolean;
  preview: boolean;
  review: boolean;
  personalReview?: string;
  transcript?: { context: string; selection?: string; refs: Source[] };
  useDefault: boolean;
  limit?: MicrophoneLimit;
  gate: AudioGate;
  context?: AudioContext;
  stream?: MediaStream;
  node?: AudioWorkletNode;
  vad?: VoiceActivity;
  stt?: AbortController;
  processing: boolean;
  scope?: Obj;
  selection?: string;
  inputContext?: string;
  cameraContext?: string;
  pendingRefs?: Source[];
  turn?: Turn;
  playing?: {
    audio: HTMLAudioElement;
    level?: (time: number) => number;
    chars: number;
    offset: number;
    checked?: boolean;
    hold?: { elapsed: number; quiet: number };
  };
  echoUntil: number;
};

function turn(id?: string, refs: Source[] = []): Turn {
  return {
    id,
    refs,
    sent: "",
    heard: 0,
    done: false,
    queued: 0,
    marked: false,
  };
}

function scope(h: Hub, props: Props, service: Obj, extra: Source[] = []) {
  const refs = new Map<string, Source>();
  const add = (r: Source) =>
    refs.set(r.kind + ":" + r.id + ":" + (r.rev || ""), r);
  for (const r of extra) add(r);
  if (h.cid) add({ kind: "chat", id: h.cid });
  if (h.project) add({ kind: "project", id: h.project.id });
  for (const f of [...(h.doc ? [h.doc] : []), ...(props.attachments || [])])
    if (f.rev) add({ kind: "file", id: f.id, rev: f.rev });
  return {
    consent: true,
    local: h.local,
    connection: service.connection,
    connectionRev: service.rev,
    model: service.model,
    refs: [...refs.values()],
  };
}

function destination(h: Hub, mode: string) {
  const { stt, tts } = h.catalog.services;
  const models = h.catalog.models.filter((m) => h.models.includes(m.id));
  return JSON.stringify([
    h.user.id,
    h.local,
    mode !== "read" && stt,
    mode === "talk" && h.user.prefs.voiceReview === true,
    mode !== "dictate" && tts,
    mode === "talk" &&
      models.map((m) => [m.id, m.rev, m.connectionRev, m.target, m.external]),
  ]);
}

function inputContext(h: Hub) {
  return JSON.stringify([
    h.cid,
    h.leaf,
    h.project?.id,
    h.collection?.id,
    h.collection?.rev,
    h.assistant?.id,
    h.assistant?.rev,
    h.assistant?.releaseId,
    h.temp,
    h.local,
  ]);
}
function enableInput(s: Session, pending: boolean) {
  const available =
    !!s.limit?.active &&
    !pending &&
    !s.muted &&
    !s.review &&
    (!s.manual || s.held);
  s.stream?.getAudioTracks().forEach((track) => {
    track.enabled = available;
  });
}
function releaseCapture(s: Session) {
  s.limit?.stop();
  s.limit = undefined;
  if (s.node) {
    s.node.port.onmessage = null;
    s.node.onprocessorerror = null;
    s.node.port.close();
    s.node.disconnect();
    s.node = undefined;
  }
  s.stream?.getTracks().forEach((x) => {
    x.onended = null;
    x.stop();
  });
  s.stream = undefined;
  s.vad = undefined;
  if (s.context) s.context.onstatechange = null;
  if (s.context && s.context.state !== "closed")
    void s.context.close().catch(() => {});
  s.context = undefined;
}

function reviewContext(h: Hub, props: Props) {
  return JSON.stringify([
    inputContext(h),
    h.doc?.id,
    h.doc?.rev,
    h.doc?.anchor,
    h.doc?.proposal,
    props.attachments?.map((f) => [f.id, f.rev, f.anchor]),
  ]);
}

function transcriptEdit(props: Props, value: string) {
  const text = value.trim();
  return text && !voiceCommand(text) ? props.editTarget(text) : undefined;
}

export default function Voice(props: Props) {
  const h = useHub(),
    prefs = h.user.prefs,
    sv = h.catalog.services;
  const [state, status] = useState(""),
    [error, err] = useState("");
  const [caption, sub] = useState(""),
    [speaking, reply] = useState(false);
  const [history, record] = useState<VoiceTurn[]>([]);
  const [input, hearing] = useState<
    "idle" | "recording" | "partial" | "recognizing"
  >("idle");
  const [transcript, revise] = useState("");
  const [reviewEdit, previewEdit] = useState<Ref>();
  const [cut, interrupted] = useState(false);
  const [muted, mute] = useState(false),
    [speaker, sound] = useState(true),
    [paused, pause] = useState(false),
    [full, focus] = useState(false);
  const [language, choose] = useState(prefs.speechLang || "auto");
  const [fallback, offerDefault] = useState("");
  const [seconds, warn] = useState(0);
  const meter = useRef<HTMLMeterElement>(null);
  const volume = useRef(0);
  const jumping = useRef(false);
  const current = useRef<Session | null>(null);
  const latest = useRef({ props, h, language });
  latest.current = { props, h, language };

  function valid(s: Session) {
    return (
      current.current === s &&
      (!s.limit || s.limit.active) &&
      latest.current.h.can("voice") &&
      !document.hidden &&
      s.target === destination(latest.current.h, s.mode)
    );
  }
  function updateMeter(value: number) {
    volume.current = value;
    if (meter.current) {
      meter.current.value = value;
      meter.current.parentElement?.style.setProperty("--volume", String(value));
    }
  }
  function resetInput(s: Session) {
    if (s.playing?.hold) {
      s.playing.hold = undefined;
      pause(true);
    }
    s.held = false;
    hearing("idle");
    s.selection = undefined;
    s.inputContext = undefined;
    if (current.current === s) enableInput(s, latest.current.props.pending);
    s.scope = undefined;
    s.vad?.reset();
    s.stt?.abort();
    s.stt = undefined;
    s.processing = false;
    updateMeter(0);
  }
  function mark(s: Session) {
    const part = s.turn;
    if (!part?.id || part.marked || (part.done && !part.queued)) return;
    const player = s.playing;
    const ratio = player ? player.audio.currentTime / player.audio.duration : 0;
    const chars =
      player && Number.isFinite(ratio) && ratio > 0
        ? player.offset + Math.floor(player.chars * Math.min(ratio, 1))
        : part.heard;
    part.marked = true;
    if (current.current === s) {
      interrupted(true);
      record((items) =>
        items.map((item) =>
          item.id === part.id ? { ...item, heard: chars } : item,
        ),
      );
    }
    queueMicrotask(() => {
      void call("messages/" + part.id + "/heard", "POST", {
        characters: chars,
      }).catch(() => {});
    });
  }
  function stopAudio(s: Session) {
    s.gate.interrupt();
    if (s.turn) s.turn.queued = 0;
    s.playing = undefined;
    pause(false);
  }
  function interrupt(s: Session, cancel = true) {
    const part = s.turn;
    mark(s);
    stopAudio(s);
    s.turn = undefined;
    if (cancel && part?.id && !part.done && latest.current.props.busy)
      latest.current.props.stop();
    if (s.stream) status("listen");
  }
  function destroy(cancel = true) {
    const s = current.current;
    current.current = null;
    if (s) {
      resetInput(s);
      interrupt(s, cancel);
      releaseCapture(s);
    }
    status("");
    sub("");
    record([]);
    revise("");
    previewEdit(undefined);
    interrupted(false);
    hearing("idle");
    err("");
    mute(false);
    focus(false);
    offerDefault("");
    sound(true);
  }
  function end() {
    window.dispatchEvent(new Event("bob:hangup"));
    latest.current.props.setMode("");
  }
  function expire(s: Session) {
    if (current.current !== s) return;
    // Drop the input and queued audio. An already accepted text request may finish.
    destroy(false);
    end();
    notify(stoppedNotice());
  }
  function lost(s: Session, why: string) {
    if (current.current !== s) return;
    end();
    status("lost");
    err(
      why +
        " " +
        t(
          "Du kannst im Chat weiterschreiben.",
          "You can continue typing in the chat.",
        ),
    );
  }
  function begin(which: string, m?: Msg, useDefault = false) {
    if (current.current) {
      const toggle = which === current.current.mode && which !== "read";
      end();
      if (toggle) return;
      if (which !== "read") latest.current.props.setMode(which);
    }
    const { h } = latest.current,
      sv = h.catalog.services;
    const missing = which === "read" ? !sv.tts : !sv.stt;
    const models = h.catalog.models.filter((x) => h.models.includes(x.id));
    const external =
      which === "read"
        ? sv.tts?.external
        : sv.stt?.external ||
          (which === "talk" && models.some((x) => x.external));
    const issue =
      h.local && external
        ? t(
            "Nur lokal · Externe Sprachdienste sind gesperrt.",
            "Local only · External speech services are blocked.",
          )
        : missing
          ? t(
              "Sprachdienst fehlt. Unter Verwaltung → Dienste einrichten.",
              "Missing speech service. Configure in Administration → Services.",
            )
          : which === "talk" && !h.model
            ? t("Wähle zuerst ein Chatmodell.", "Choose a chat model first.")
            : "";
    if (issue) {
      end();
      status("missing");
      err(issue);
      return;
    }
    if (which !== "read") choose(h.user.prefs.speechLang || "auto");
    sub("");
    offerDefault("");
    void start(which, m, useDefault);
  }

  useLayoutEffect(() => {
    function readingEvent(e: Event) {
      begin("read", (e as CustomEvent<Msg>).detail);
    }
    function off() {
      destroy();
    }
    function sent(e: Event) {
      const s = current.current;
      if (s?.mode !== "talk" || !valid(s) || s.review) return;
      const id = (e as CustomEvent<string>).detail;
      if (!id || s.turn?.id === id) return;
      s.turn = turn(id, s.pendingRefs);
      record((items) =>
        [...items.filter((item) => item.id !== id), { id }].slice(-30),
      );
      interrupted(false);
      hearing("idle");
      s.scope = undefined;
      s.pendingRefs = undefined;
      status("process");
    }
    function hidden() {
      if (document.hidden) end();
    }
    function disconnected() {
      if (current.current)
        lost(
          current.current,
          t("Keine Netzwerkverbindung.", "No network connection."),
        );
    }
    function mode(e: Event) {
      begin((e as CustomEvent<string>).detail);
    }
    function blur() {
      if (current.current?.held) abortPress(current.current);
    }
    window.addEventListener("blur", blur);
    window.addEventListener("bob:read", readingEvent);
    window.addEventListener("bob:hangup", off);
    window.addEventListener("bob:voice-sent", sent);
    window.addEventListener("bob:voice-mode", mode);
    window.addEventListener("pagehide", end);
    window.addEventListener("offline", disconnected);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("bob:read", readingEvent);
      window.removeEventListener("bob:hangup", off);
      window.removeEventListener("bob:voice-sent", sent);
      window.removeEventListener("bob:voice-mode", mode);
      window.removeEventListener("pagehide", end);
      window.removeEventListener("offline", disconnected);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
      destroy(false);
    };
  }, []);
  useEffect(() => {
    if (props.mode && current.current?.mode !== props.mode) begin(props.mode);
  }, [props.mode]);
  useLayoutEffect(() => {
    const s = current.current;
    if (!s) return;
    if (s.limit && !s.limit.active) {
      expire(s);
      return;
    }
    if (!valid(s) || h.page !== "chat") {
      end();
      return;
    }
    // The compact layout can hide the entire chat without unmounting it.
    if (document.querySelector(".chatPane[hidden]")) {
      end();
      return;
    }
    if (
      s.transcript &&
      (props.pending || s.transcript.context !== reviewContext(h, props))
    ) {
      end();
      return;
    }
    if (s.personalReview && s.personalReview !== reviewContext(h, props)) {
      end();
      return;
    }
    if (
      s.mode !== "read" &&
      !s.personalReview &&
      (h.dialog?.name === "task" || h.dialog?.name === "memory")
    ) {
      // Private details may be discussed while reviewing a reminder. Release
      // the actual device even if a permission prompt is still outstanding.
      s.personalReview = reviewContext(h, props);
      s.review = true;
      s.pendingRefs = undefined;
      resetInput(s);
      interrupt(s, false);
      releaseCapture(s);
      sub("");
      status("approval");
    }
    if (h.dialog?.type === "screen" || h.dialog?.type === "camera")
      s.cameraContext ??= inputContext(h);
    if (s.cameraContext && s.cameraContext !== inputContext(h)) {
      end();
      return;
    }
    if (!props.pending) s.cameraContext = undefined;
    if (props.pending) focus(false);
  });
  useLayoutEffect(() => {
    const s = current.current;
    if (!s?.stream) return;
    if (props.pending || muted || s.review) resetInput(s);
    enableInput(s, props.pending);
    if (
      !props.pending &&
      !s.review &&
      !s.processing &&
      !s.turn &&
      state === "process"
    )
      status("listen");
  }, [props.pending, muted, state]);

  function idle(s: Session) {
    if (!valid(s)) return;
    if (s.mode === "read") {
      end();
      return;
    }
    if (s.turn?.done) s.turn = undefined;
    status(s.turn ? "process" : "listen");
  }
  function playText(s: Session, part: Turn, text: string, offset: number) {
    const { h, props } = latest.current,
      svc = h.catalog.services.tts;
    if (!s.speaker || !svc || !text || !valid(s)) return;
    const body = {
      ...scope(h, props, svc, part.refs),
      text,
      speed: Number(h.user.prefs.speed || 1),
      voice: h.user.prefs.voice || undefined,
    };
    const token = s.gate.current();
    ++part.queued;
    void s.gate
      .enqueue(
        (signal) => {
          if (!valid(s)) throw new DOMException("Aborted", "AbortError");
          return call<Blob>("voice/tts", "POST", body, signal, true);
        },
        async (blob, onStop) => {
          if (!valid(s)) return;
          const url = URL.createObjectURL(blob),
            audio = new Audio(url),
            chars = Array.from(text).length;
          try {
            await new Promise<void>((resolve, reject) => {
              s.playing = { audio, chars, offset };
              if (
                s.context &&
                !matchMedia("(prefers-reduced-motion: reduce)").matches
              )
                void speechEnvelope(s.context, blob)
                  .then((level) => {
                    if (s.playing?.audio === audio) s.playing.level = level;
                  })
                  .catch(() => {
                    /* Playback also works without a waveform. */
                  });
              onStop(() => {
                audio.onended = null;
                audio.onerror = null;
                audio.pause();
                audio.removeAttribute("src");
                audio.load();
                resolve();
              });
              audio.onended = () => {
                part.heard = offset + chars;
                resolve();
              };
              audio.onerror = () =>
                reject(
                  Error(
                    t(
                      "Audio kann nicht abgespielt werden.",
                      "Audio playback failed.",
                    ),
                  ),
                );
              status("speak");
              reply(true);
              sub(text);
              void audio.play().catch(reject);
            });
          } finally {
            audio.onended = null;
            audio.onerror = null;
            URL.revokeObjectURL(url);
            if (s.playing?.audio === audio) {
              s.playing = undefined;
              s.echoUntil = performance.now() + 120;
            }
          }
        },
        (e) => {
          if (!valid(s)) return;
          if (s.mode === "read") {
            lost(s, (e as Error).message);
            return;
          }
          mark(s);
          stopAudio(s);
          sound(false);
          s.speaker = false;
          err(
            t(
              "Sprachausgabe pausiert. Das Gespräch läuft als Text weiter. ",
              "Speech output paused. Replies continue as text. ",
            ) + (e as Error).message,
          );
          idle(s);
        },
      )
      .then(() => {
        if (!valid(s) || token !== s.gate.current() || s.turn !== part) return;
        if (--part.queued === 0) idle(s);
        else status("process");
      });
  }
  function respond(s: Session, part: Turn, text: string, done: boolean) {
    part.done = done;
    const clean = readableSpeech(text);
    // A correction may change an already played prefix. Never repeat it.
    if (!clean.startsWith(part.sent)) {
      mark(s);
      stopAudio(s);
      part.sent = clean;
    } else {
      let rest = clean.slice(part.sent.length);
      while (rest) {
        const end = speechBoundary(rest, done);
        if (!end) break;
        const chunk = rest.slice(0, end);
        part.sent += chunk;
        rest = rest.slice(end);
        const spoken = chunk.trim();
        playText(
          s,
          part,
          spoken,
          Array.from(part.sent.trimEnd()).length - Array.from(spoken).length,
        );
      }
    }
    if (!s.playing) {
      reply(true);
      sub(
        clean
          ? clean.slice(-1600)
          : done && text
            ? t("Vollständige Antwort im Chat.", "Full reply in chat.")
            : "",
      );
    }
    if (!part.queued) idle(s);
  }
  useEffect(() => {
    const s = current.current,
      m = props.answer;
    if (!s?.turn || s.mode !== "talk" || s.turn.id !== m?.id || !m || !valid(s))
      return;
    if (["failed", "stopped", "interrupted", "restricted"].includes(m.state)) {
      interrupt(s, false);
      if (m.state === "restricted") {
        sub("");
        interrupted(false);
        record((items) => items.filter((item) => item.id !== m.id));
      }
      if (m.meta.error) err(m.meta.error);
      return;
    }
    if (m.meta.edit) {
      if (m.state === "done") {
        s.turn = undefined;
        s.review = true;
        resetInput(s);
        focus(false);
        status("approval");
        reply(true);
        sub(
          t(
            "Änderungen bitte am Bildschirm prüfen.",
            "Review changes on screen.",
          ),
        );
      }
      return;
    }
    // Office generation uses structured model text intended for the converter.
    // Never queue that text for synthesis or use it as a subtitle.
    if (m.meta.generate || m.meta.generated || m.meta.outputs?.length) {
      reply(true);
      if (m.state === "done") {
        s.turn = undefined;
        sub(
          t(
            "Dateiauftrag abgeschlossen. Details stehen im Chat.",
            "File request complete. See chat for details.",
          ),
        );
        status("listen");
      } else {
        sub(t("Datei wird erstellt …", "Creating file…"));
        status("process");
      }
      return;
    }
    respond(s, s.turn, m.text, m.state === "done");
  }, [props.answer?.text, props.answer?.state, props.answer?.id]);

  async function dispatchSpoken(s: Session, text: string, refs: Source[]) {
    const { props, h } = latest.current;
    const command = voiceCommand(text);
    if (command) {
      const file =
        command.kind === "open" &&
        visibleFile(command.name, props.attachments || [], h.docs);
      // Opening a different file changes the context of the next question.
      // Stop capture first. Neither command authorizes an upload or a write.
      end();
      if (command.kind === "draft") {
        if (h.can("office"))
          h.open("newFile", {
            lang: "docx",
            title: command.title || t("Entwurf", "Draft"),
          });
        else
          notify(
            t(
              "Keine Berechtigung für neue Dokumente.",
              "You cannot create documents.",
            ),
          );
      } else if (file) h.show(file);
      else
        notify(
          t(
            "Nenne eine angehängte oder geöffnete Datei eindeutig.",
            "Use the exact name of an attached or open file.",
          ),
        );
      return;
    }
    s.pendingRefs = refs;
    await props.speak(text);
  }

  async function decideTranscript(s: Session, value?: string) {
    const check = s.transcript;
    const { props, h } = latest.current;
    const text = value?.trim();
    if (!check || props.pending || !valid(s) || (value !== undefined && !text))
      return;
    const target = text ? transcriptEdit(props, text) : undefined;
    if (
      check.context !== reviewContext(h, props) ||
      check.selection !== officeSelection(h.doc)?.anchor ||
      (text &&
        (target?.id !== reviewEdit?.id ||
          target?.rev !== reviewEdit?.rev ||
          target?.anchor !== reviewEdit?.anchor))
    ) {
      end();
      notify(
        t(
          "Auswahl oder Gespräch geändert. Sprachtext verworfen.",
          "Selection or conversation changed. Transcript discarded.",
        ),
      );
      return;
    }
    if (!s.limit?.activity(true)) return;
    s.transcript = undefined;
    revise("");
    previewEdit(undefined);
    s.review = false;
    s.processing = !!text;
    status(text ? "process" : "listen");
    if (!text) return;
    sub(text.slice(-4000));
    try {
      await dispatchSpoken(s, text, check.refs);
    } catch (e) {
      if (valid(s)) lost(s, (e as Error).message);
    } finally {
      if (current.current === s) {
        s.processing = false;
        if (!s.turn && !s.review) status("listen");
      }
    }
  }

  function sameInput(s: Session) {
    const { props, h } = latest.current;
    if (
      s.inputContext === inputContext(h) &&
      (s.mode !== "talk" || s.selection === officeSelection(h.doc)?.anchor) &&
      JSON.stringify(s.scope) ===
        JSON.stringify(scope(h, props, h.catalog.services.stt))
    )
      return true;
    resetInput(s);
    sub("");
    status("listen");
    err(
      t(
        "Der Gesprächskontext hat sich geändert. Bitte noch einmal sprechen.",
        "The chat context changed. Please speak again.",
      ),
    );
    return false;
  }
  async function transcribe(
    s: Session,
    frames: Float32Array[],
    partial: boolean,
    tooLong = false,
  ) {
    if (
      !s.scope ||
      !s.context ||
      !valid(s) ||
      s.muted ||
      s.review ||
      latest.current.props.pending
    )
      return;
    if (partial && (!s.preview || s.stt)) return;
    if (!sameInput(s)) return;
    const ctrl = new AbortController(),
      data = new FormData();
    s.stt?.abort();
    s.stt = ctrl;
    data.append("scope", JSON.stringify(s.scope));
    data.append("language", latest.current.language);
    data.append(
      "file",
      wav(frames, captureRate(s.context.sampleRate)),
      "voice.wav",
    );
    if (!partial) {
      s.processing = true;
      hearing("recognizing");
      status("process");
      updateMeter(0);
    }
    try {
      const r = await call<{ text: string }>(
        "voice/stt",
        "POST",
        data,
        ctrl.signal,
      );
      if (!valid(s) || ctrl.signal.aborted || s.stt !== ctrl) return;
      const { props, h } = latest.current;
      if (!s.scope || s.muted || props.pending || s.review) return;
      if (!sameInput(s)) return;
      const text = r.text.trim();
      if (!partial) hearing("idle");
      if (!text) {
        if (!partial) {
          sub("");
          status("listen");
        }
        return;
      }
      reply(false);
      sub(text.slice(-4000));
      if (partial) {
        hearing("partial");
        return;
      }
      s.limit?.activity();
      if (s.mode === "dictate" || tooLong) {
        props.change([props.text, text].filter(Boolean).join(" "));
        end();
        if (tooLong)
          notify(
            t(
              "Aufnahmelimit erreicht. Text vor dem Senden prüfen.",
              "Recording limit reached. Review the text before sending.",
            ),
          );
        return;
      }
      const target = transcriptEdit(props, text);
      const picked =
        target && target.id === h.doc?.id ? officeSelection(h.doc) : undefined;
      // Do not silently widen a picked cell or switch to another address when
      // a speech engine drops, joins or duplicates a word.
      if (
        h.user.prefs.voiceReview === true ||
        (picked?.picked && target?.anchor !== picked.anchor)
      ) {
        s.transcript = {
          context: reviewContext(h, props),
          selection: s.selection,
          refs: s.scope.refs,
        };
        s.review = true;
        resetInput(s);
        sub("");
        revise(text);
        previewEdit(target);
        status("approval");
        return;
      }
      await dispatchSpoken(s, text, s.scope.refs);
      if (valid(s) && s.stt === ctrl && !s.turn && !s.review) status("listen");
    } catch (e) {
      if (!partial && !ctrl.signal.aborted && s.stt === ctrl)
        lost(
          s,
          e instanceof TypeError
            ? t(
                "Spracherkennung nicht erreichbar. Prüfe die Netzwerkverbindung.",
                "Transcription unavailable. Check your connection.",
              )
            : (e as Error).message,
        );
    } finally {
      if (s.stt === ctrl) {
        s.stt = undefined;
        s.processing = false;
      }
    }
  }
  function frame(s: Session, samples: Float32Array) {
    if (
      s !== current.current ||
      !s.limit?.active ||
      !s.vad ||
      !s.context ||
      s.processing ||
      s.muted ||
      s.review
    )
      return;
    const { h, props } = latest.current;
    if (props.pending || document.hidden) return;
    const player = s.playing;
    const event = s.vad.step(
      samples,
      s.manual,
      s.held,
      !!player || performance.now() < s.echoUntil,
      !!player &&
        !player.checked &&
        !player.audio.paused &&
        player.audio.currentTime > 0,
    );
    updateMeter(Math.min(1, event.rms * 8));
    if (event.onset) {
      s.limit?.onset();
      interrupt(s);
      s.scope = scope(h, props, h.catalog.services.stt);
      s.inputContext = inputContext(h);
      s.selection = officeSelection(h.doc)?.anchor;
      hearing("recording");
      reply(false);
      sub("");
      err("");
    } else if (player && event.hold && valid(s)) {
      // Silence the current element locally while the unchanged input gate
      // checks the next syllable. No transcription, upload, turn change or
      // queue cancellation is allowed on the provisional signal.
      player.checked = true;
      player.hold = { elapsed: 0, quiet: 0 };
      player.audio.pause();
    } else if (player?.hold) {
      // A soft consonant or a short break between words can split adjacent
      // syllables. Allow that break while bounding any unconfirmed hold.
      const step = (1000 * samples.length) / captureRate(s.context.sampleRate);
      player.hold.elapsed += step;
      player.hold.quiet = event.sustained ? 0 : player.hold.quiet + step;
      if (player.hold.quiet >= 420 || player.hold.elapsed >= 940) {
        player.hold = undefined;
        if (valid(s) && s.speaker && !s.manual && player.audio.paused)
          resume(s, player.audio);
      }
    }
    if (event.discarded) resetInput(s);
    if (event.preview) void transcribe(s, event.preview, true);
    if (event.complete) {
      if (s.manual) pushEnd(s);
      void transcribe(s, event.complete, false, event.tooLong);
    }
  }

  const allowedTts = !!sv.tts && !(h.local && sv.tts.external);
  async function start(
    request: string,
    msg?: Msg,
    useDefault = false,
    previous?: Session,
  ) {
    if (
      !request ||
      (current.current && current.current !== previous) ||
      document.hidden
    )
      return;
    const { h } = latest.current,
      prefs = h.user.prefs;
    const service = h.catalog.services.tts,
      output = !!service && !(h.local && service.external);
    const s: Session = previous ?? {
      mode: request,
      useDefault,
      target: destination(h, request),
      speaker: output,
      muted: false,
      held: false,
      manual: !!prefs.push,
      preview: !!prefs.voicePreview,
      processing: false,
      review: false,
      gate: new AudioGate(),
      echoUntil: 0,
    };
    if (previous) {
      if (
        current.current !== previous ||
        !s.personalReview ||
        !valid(s) ||
        latest.current.props.pending ||
        s.personalReview !== reviewContext(h, latest.current.props)
      )
        return;
      s.personalReview = undefined;
      s.review = false;
      s.muted = false;
      mute(false);
    }
    current.current = s;
    volume.current = 0;
    focus(
      !previous &&
        request === "talk" &&
        !h.doc &&
        !latest.current.props.attachments?.length,
    );
    err("");
    status("connect");
    sound(s.speaker);
    let connecting: AudioContext | undefined;
    try {
      if (request === "read") {
        if (!msg || !readableSpeech(msg.text))
          throw Error(t("Kein vorlesbarer Text.", "No readable text."));
        const refs: Source[] = (msg.meta.context || [])
          .filter((x: Obj) => x.kind === "file")
          .map((x: Obj) => ({ id: x.id, kind: "file", rev: x.rev }));
        s.turn = turn(undefined, refs);
        respond(s, s.turn, msg.text, true);
        return;
      }
      s.limit = new MicrophoneLimit(
        warn,
        () => expire(s),
        () => !!s.playing && !s.playing.audio.paused,
      );
      const ac = captureContext();
      connecting = ac;
      s.context = ac;
      const stream = await connectMicrophone(
        ac,
        h.user.id,
        useDefault,
        () => valid(s) && s.context === ac,
        (e) => {
          if (s.context === ac) lost(s, e.message);
        },
      );
      if (!stream) return;
      if (!valid(s) || s.context !== ac) {
        stream.getTracks().forEach((x) => x.stop());
        return;
      }
      s.stream = stream;
      s.limit?.activity();
      const track = stream.getAudioTracks()[0];
      // If the device cannot confirm echo cancellation, do not listen to the
      // loudspeaker hands-free. Holding the key also cuts playback immediately.
      if (
        !s.manual &&
        request === "talk" &&
        s.speaker &&
        !track.getSettings?.().echoCancellation
      ) {
        s.manual = true;
        err(
          t(
            "Echounterdrückung nicht bestätigt. Bitte die Sprechtaste verwenden.",
            "Echo cancellation unavailable. Please use push-to-talk.",
          ),
        );
      }
      enableInput(s, latest.current.props.pending);
      const source = ac.createMediaStreamSource(stream),
        worklet = new AudioWorkletNode(ac, "chatbob-capture");
      s.node = worklet;
      s.vad = new VoiceActivity(
        captureRate(ac.sampleRate),
        Math.min(0.12, Math.max(0.005, Number(prefs.threshold) || 0.028)),
        Math.min(2200, Math.max(250, Number(prefs.silence) || 750)),
        s.preview,
      );
      worklet.port.onmessage = (e) =>
        frame(s, captureFrame(e.data, ac.sampleRate));
      worklet.onprocessorerror = () =>
        lost(s, t("Audioaufnahme angehalten.", "Audio capture stopped."));
      source.connect(worklet);
      worklet.connect(ac.destination);
      status("listen");
    } catch (e) {
      if (current.current === s && s.context === connecting) {
        lost(s, (e as Error).message);
        if (e instanceof MissingMicrophone) offerDefault(request);
      }
    }
  }

  function muteMic(s: Session) {
    if (!s.limit?.activity()) return;
    s.muted = !s.muted;
    resetInput(s);
    mute(s.muted);
    if (!s.playing && !s.turn && !s.review) {
      sub("");
      status("listen");
    }
  }
  function toggleSpeaker(s: Session) {
    s.speaker = !s.speaker;
    sound(s.speaker);
    if (!s.speaker) {
      mark(s);
      stopAudio(s);
      if (!s.review) idle(s);
    } else err("");
  }
  function resume(s: Session, audio: HTMLAudioElement) {
    void audio.play().catch(() => {
      if (valid(s) && s.playing?.audio === audio) {
        pause(true);
        err(
          t(
            "Wiedergabe blockiert. Prüfe die Audiofreigabe der Website.",
            "Playback blocked. Check this site's audio permissions.",
          ),
        );
      }
    });
  }
  function pauseAudio(s: Session) {
    if (!s.playing) return;
    const audio = s.playing.audio;
    s.playing.hold = undefined;
    if (paused) resume(s, audio);
    else audio.pause();
    pause(!paused);
  }
  function pushStart(s: Session) {
    if (s.muted || s.review || props.pending || s.processing || s.held) return;
    if (!s.limit?.activity()) return;
    s.held = true;
    enableInput(s, props.pending);
    interrupt(s);
  }
  function pushEnd(s: Session) {
    if (!s.held) return;
    s.held = false;
    enableInput(s, props.pending);
  }
  function abortPress(s: Session) {
    if (!s.held) return;
    resetInput(s);
    sub("");
  }
  function stop(s: Session) {
    if (s.mode === "read" || !s.stream) {
      end();
      return;
    }
    interrupt(s);
    resetInput(s);
    sub("");
  }
  function changeLanguage(value: string) {
    if (current.current) {
      resetInput(current.current);
      if (!speaking) sub("");
    }
    choose(value);
  }
  const languageOptions = (
    <>
      <option value="auto">{t("Automatisch", "Automatic")}</option>
      <option value="de">Deutsch</option>
      <option value="en">English</option>
    </>
  );

  const s = current.current;
  if (!state) return null;
  if (!s)
    return (
      <div className="voiceBox stack tight">
        <div className="row">
          <VoiceOrb state="lost" />
          <strong className="grow" role="status">
            {state === "missing"
              ? t("Sprache nicht verfügbar", "Voice unavailable")
              : t("Verbindung verloren", "Connection lost")}
          </strong>
          <Icon label={t("Schließen", "Close")} onClick={end}>
            <X />
          </Icon>
        </div>
        <Issue error={error} />
        {fallback && (
          <button
            className="defaultMic"
            type="button"
            onClick={() => {
              props.setMode(fallback);
              begin(fallback, undefined, true);
            }}
          >
            {t(
              "Einmal mit Standardmikrofon starten",
              "Use default microphone once",
            )}
          </button>
        )}
      </div>
    );
  const approval = props.pending || s.review;
  const labels: Obj = {
    connect: t("Verbinde", "Connecting"),
    listen: t("Höre zu", "Listening"),
    process: t("Verarbeite", "Processing"),
    speak: t("Spreche", "Speaking"),
    approval: t("Warte auf Freigabe", "Awaiting approval"),
  };
  const mic = !!s.stream;
  const orb = (
    <VoiceOrb
      state={
        approval ? "approval" : paused ? "paused" : muted ? "muted" : state
      }
      level={() =>
        s.playing
          ? (s.playing.level?.(s.playing.audio.currentTime) ?? 0)
          : volume.current
      }
    />
  );
  const bar = (
    <div
      className={"voiceBox stack tight " + (full ? "focusVoice" : "")}
      data-voice-state={muted ? "mute" : paused ? "pause" : state}
      data-input={input}
    >
      <div className="row wrap">
        <div className="voiceState row">
          {!full && orb}
          <strong role="status">
            {s.transcript
              ? t("Aufnahme pausiert", "Recording paused")
              : approval
                ? s.personalReview && !props.pending
                  ? t("Mikrofon aus", "Microphone off")
                  : labels.approval
                : paused
                  ? t("Pausiert", "Paused")
                  : muted
                    ? t("Stumm", "Muted")
                    : labels[state]}
          </strong>
          {mic && (
            <meter
              ref={meter}
              min={0}
              max={1}
              aria-label={t("Lautstärke", "Level")}
            />
          )}
          {mic && (
            <select
              value={language}
              disabled={approval || s.processing}
              aria-label={t("Spracherkennung", "Speech recognition")}
              onChange={(e) => changeLanguage(e.target.value)}
            >
              {languageOptions}
            </select>
          )}
        </div>
        <div className="voiceButtons row">
          {mic && (
            <Icon
              label={
                muted
                  ? t("Mikrofon einschalten", "Unmute microphone")
                  : t("Mikrofon stummschalten", "Mute microphone")
              }
              aria-pressed={muted}
              disabled={!!s.transcript}
              onClick={() => muteMic(s)}
            >
              {muted ? <MicOff /> : <Mic />}
            </Icon>
          )}
          {s.mode === "talk" && allowedTts && (
            <Icon
              label={t("Lautsprecher", "Speaker")}
              aria-pressed={speaker}
              onClick={() => toggleSpeaker(s)}
            >
              {speaker ? <Volume2 /> : <VolumeX />}
            </Icon>
          )}
          {s.playing && (
            <Icon
              label={paused ? t("Fortsetzen", "Resume") : "Pause"}
              onClick={() => pauseAudio(s)}
            >
              {paused ? <Play /> : <Pause />}
            </Icon>
          )}
          <Icon
            label={
              s.mode === "read"
                ? t("Wiedergabe stoppen", "Stop playback")
                : t("Unterbrechen", "Interrupt")
            }
            disabled={approval}
            onClick={() => stop(s)}
          >
            <Square />
          </Icon>
          <Icon
            label={
              full
                ? t("Fokusansicht schließen", "Close focus view")
                : t("Fokusansicht", "Focus view")
            }
            disabled={approval}
            onClick={() => {
              if (s.held) resetInput(s);
              jumping.current = false;
              focus(!full);
            }}
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </Icon>
          <Icon
            className="voiceEnd"
            label={t("Auflegen", "Hang up")}
            onClick={end}
          >
            <PhoneOff />
          </Icon>
        </div>
      </div>
      {state === "connect" && !full && s.mode !== "read" && (
        <small>
          {t(
            "Falls der Browser fragt, erlaube den Mikrofonzugriff.",
            "Allow microphone access if your browser asks.",
          )}
        </small>
      )}
      {full && !s.transcript && (
        <VoiceFocus
          orb={orb}
          mode={s.mode}
          state={state}
          active={s.turn?.id}
          history={history}
          manual={s.manual}
          muted={muted}
          speaker={speaker}
          paused={paused}
          preview={s.preview}
          interrupted={cut}
          attachments={props.attachments || []}
          caption={caption}
          speaking={speaking}
          input={input}
          jump={(id) => {
            jumping.current = true;
            if (s.held) resetInput(s);
            focus(false);
            requestAnimationFrame(() => {
              if (!valid(s)) return;
              const el = document.getElementById("msg-" + id);
              el?.scrollIntoView({ block: "center", inline: "nearest" });
              el?.focus({ preventScroll: true });
            });
          }}
        />
      )}
      <VoiceTimeout seconds={seconds} limit={s.limit} />
      {s.transcript && (
        <div className="transcriptReview stack tight">
          <label>
            <strong>{t("Erkannten Text prüfen", "Review transcript")}</strong>
            <textarea
              autoFocus
              value={transcript}
              rows={full ? 4 : 2}
              onChange={(e) => {
                revise(e.target.value);
                previewEdit(transcriptEdit(props, e.target.value));
              }}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {reviewEdit ? (
            <small
              aria-live="polite"
              aria-atomic="true"
              className="transcriptTarget"
            >
              <strong>{t("Änderungsziel", "Edit target")}</strong>{" "}
              <bdi>{reviewEdit.name}</bdi> · v{reviewEdit.rev} ·{" "}
              {reviewEdit.anchor ||
                t(
                  "Nicht auf eine Auswahl begrenzt",
                  "Not limited to a selection",
                )}
            </small>
          ) : h.doc ? (
            <small>
              {t("Geöffnet", "Open")} · <bdi>{h.doc.name}</bdi> · v{h.doc.rev}
              {s.transcript.selection && " · " + s.transcript.selection}
            </small>
          ) : null}
          <small>
            {t(
              "Der Sprachdienst hat den Ton verarbeitet. Prüfe den Text, bevor du ihn bestätigst.",
              "The speech service has processed the audio. Check the text before confirming.",
            )}
          </small>
          <div className="row wrap">
            <button
              type="button"
              className="primary"
              disabled={!transcript.trim() || props.pending}
              onClick={() => void decideTranscript(s, transcript)}
            >
              {t("Text bestätigen", "Confirm transcript")}
            </button>
            <button
              type="button"
              disabled={props.pending}
              onClick={() => void decideTranscript(s)}
            >
              {t("Neu sprechen", "Try speaking again")}
            </button>
          </div>
        </div>
      )}
      {!s.transcript &&
        (s.personalReview ||
          (mic && (s.manual || s.review || (!full && caption)))) && (
          <div className="row wrap voiceEntry">
            {s.manual && !s.review && (
              <button
                className="talkKey grow"
                type="button"
                disabled={muted || props.pending || s.processing}
                onPointerDown={(e) => {
                  if (e.isPrimary && e.button === 0) {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    pushStart(s);
                  }
                }}
                onPointerUp={() => pushEnd(s)}
                onContextMenu={(e) => e.preventDefault()}
                onPointerCancel={() => abortPress(s)}
                onLostPointerCapture={() => abortPress(s)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    if (!e.repeat) pushStart(s);
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") pushEnd(s);
                }}
                onBlur={() => abortPress(s)}
              >
                {t("Zum Sprechen halten", "Hold to speak")}
              </button>
            )}
            {s.review && (
              <button
                type="button"
                disabled={props.pending}
                onClick={() => {
                  if (s.personalReview) {
                    void start(s.mode, undefined, s.useDefault, s);
                    return;
                  }
                  if (!s.limit?.activity(true)) return;
                  s.review = false;
                  status("listen");
                  sub("");
                }}
              >
                {t("Weiter zuhören", "Resume listening")}
              </button>
            )}
            {!full && caption && (
              <p className="voiceCaption grow" aria-live="off">
                <small>
                  {speaking
                    ? t("Antwort", "Reply")
                    : input === "partial"
                      ? t("Du · vorläufig", "You · interim")
                      : t("Du", "You")}
                </small>{" "}
                {caption.slice(-280)}
              </p>
            )}
          </div>
        )}
      {!full && !mic && caption && <p className="voiceCaption">{caption}</p>}
      {mic && s.mode === "talk" && !allowedTts && (
        <small>
          {t(
            "Sprachausgabe nicht verfügbar. Antworten erscheinen als Text.",
            "No speech synthesis available. Replies appear as text.",
          )}
        </small>
      )}
      {error && <Issue error={error} />}
    </div>
  );
  return full ? (
    <Modal
      title={t("Fokusansicht", "Focus view")}
      size="wide voiceDialog"
      restoreFocus={() => !jumping.current}
      close={() => {
        if (s.held) resetInput(s);
        focus(false);
      }}
    >
      {bar}
    </Modal>
  ) : (
    bar
  );
}

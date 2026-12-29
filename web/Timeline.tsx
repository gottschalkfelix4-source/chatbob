import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import {
  Captions,
  Camera,
  Check,
  Clock,
  Download,
  ScanText,
  X,
} from "lucide-react";
import { Markers, MediaTrack, time, useVideoCaptions } from "./MediaTrack";
import {
  type Item,
  type Obj,
  type Ref,
  call,
  good,
  invalidate,
  save,
  size,
  region,
  t,
  url,
  useData,
} from "./api";
import { useHub } from "./state";
import { Action, Busy, Field, Icon, Issue } from "./ui";
import "./timeline.css";

function Review({
  plan,
  accept,
  back,
}: {
  plan: Obj;
  accept: () => void;
  back: () => void;
}) {
  const audio = plan.mode === "audio";
  const ocr = plan.mode === "ocr";
  const title = ocr
    ? t("Erkannten Bildtext prüfen", "Review recognized text")
    : t("Übermittlung prüfen", "Review transfer");
  const cost = plan.budget.cost;
  return (
    <section className="avReview" aria-label={title}>
      <strong>{title}</strong>
      <p>
        {plan.file} · v{plan.rev} ·{" "}
        {ocr
          ? t("Nur lokale Texterkennung", "Local text recognition only")
          : audio
            ? t("Nur Tonspur als WAV", "Audio track as WAV only")
            : t(
                "Nur Standbilder und Frage",
                "Selected frames and question only",
              )}
      </p>
      <p>
        {plan.provider} · {plan.model} ·{" "}
        <strong>
          {plan.external ? t("Extern", "External") : t("Intern", "Internal")}
        </strong>
      </p>
      {!!plan.endpoint && <code>{plan.endpoint}</code>}
      {!audio && (
        <>
          {!!plan.question && <p>{plan.question}</p>}
          <div className="avFrames">
            {plan.parts.map((a: Obj) => (
              <figure key={a.start}>
                <img
                  src={a.image}
                  alt={t("Standbild bei ", "Frame at ") + time(a.start)}
                />
                <figcaption>
                  {time(a.start)} · {size(a.bytes)}
                </figcaption>
                {ocr && <p className="avOcrText">{a.text}</p>}
              </figure>
            ))}
          </div>
          {!ocr && (
            <details>
              <summary>
                {t("Anweisung an das Modell", "Model instructions")}
              </summary>
              <p>{plan.instruction}</p>
            </details>
          )}
        </>
      )}
      {audio && (
        <>
          <p>
            {time(plan.parts[0].start)} – {time(plan.parts.at(-1).end)} ·{" "}
            {t("Sprache", "Language")} {plan.language}
          </p>
          <details>
            <summary>
              {t("Tonabschnitte anzeigen", "Show audio segments")}
            </summary>
            {plan.parts.map((a: Obj) => (
              <div key={a.start}>
                {time(a.start)} – {time(a.end)} · {size(a.bytes)}
              </div>
            ))}
          </details>
        </>
      )}
      {ocr ? (
        <p>
          {t(
            "Die erkannten Texte liegen zur Prüfung vor. Erst mit dem Speichern werden sie Teil der Datei und ihrer Suchergebnisse.",
            "Review the text. Saving adds it to the file and search results.",
          )}
        </p>
      ) : (
        <p>
          {plan.calls}{" "}
          {plan.calls === 1
            ? t("Anfrage", "request")
            : t("Anfragen nacheinander", "sequential requests")}{" "}
          ·{" "}
          {cost == null
            ? t("Preis unbekannt", "Price unknown")
            : t("Geschätzt ", "Estimated ") +
              cost.toLocaleString(region, { maximumFractionDigits: 7 }) +
              " " +
              plan.currency}
        </p>
      )}
      {plan.warnings.length > 0 && (
        <p className="callout">
          {t("Kontingent fast erreicht", "Quota nearly reached")} ·{" "}
          {plan.warnings.map((w: Obj) => w.limit + " / " + w.key).join(", ")}
        </p>
      )}
      <p>
        {t(
          "Alle mit Leserecht für diese Datei sehen die neuen Zeitmarken.",
          "Everyone who can view this file will see the new markers.",
        )}{" "}
        {plan.replace > 0 &&
          t(
            "Bestehende Einträge werden ersetzt",
            "Existing entries will be replaced",
          ) +
            " (" +
            plan.replace +
            ")."}{" "}
        {plan.temporary && t("Temporäre Datei.", "Temporary file.")}
      </p>
      <div className="avRow">
        <button onClick={back}>{t("Zurück", "Back")}</button>
        <button className="primary" onClick={accept}>
          <Check />
          {ocr
            ? t("Bildtext speichern", "Save on-screen text")
            : t("Senden und speichern", "Send and save")}
        </button>
      </div>
    </section>
  );
}

export default function Timeline({
  file,
  obj,
  editable,
  select,
}: {
  file: Ref;
  obj: Item;
  editable: boolean;
  select?: (s: string) => void;
}) {
  const h = useHub();
  const base = "files/" + file.id,
    path = base + "/timeline",
    version = "?rev=" + file.rev;
  const timeline = useData<Obj>(path + version);
  const video = obj.meta.type === "video",
    src = url(path + "/media" + version);
  const media = useRef<HTMLMediaElement | null>(null),
    request = useRef<AbortController | null>(null);
  const [position, setPosition] = useState(0),
    [duration, setDuration] = useState(0),
    [showCaptions, setCaptions] = useState(true),
    [loaded, setLoaded] = useState(false),
    [playbackError, setPlaybackError] = useState(false);
  const [selected, setSelected] = useState(file.anchor || "");
  const [mode, setMode] = useState(""),
    [points, setPoints] = useState<number[]>([]);
  const [language, setLanguage] = useState("auto"),
    [model, setModel] = useState("");
  const [question, setQuestion] = useState(
    t("Was ist auf diesem Bild zu sehen?", "What is visible in this frame?"),
  );
  const [plan, review] = useState<Obj>(),
    [busy, working] = useState(""),
    [error, report] = useState("");
  const entries: Obj[] = timeline.data?.entries || [],
    frames = timeline.data?.maxFrames || 6;
  const service = h.catalog.services.stt,
    local = !!(h.local || obj.local || h.chat?.local || h.project?.local);
  const models = h.catalog.models.filter(
    (m) =>
      m.protocol === "chat" &&
      ["manual", "tested"].includes(m.caps.vision?.state) &&
      !(local && m.external),
  );
  const chosen = models.find((m) => m.id === model) || models[0];
  const canEdit = editable && obj.actions.includes("use");
  const canHear = h.can("voice") && service && !(local && service.external);
  const canSee = video && !!chosen && h.can("chat");
  const canOcr = video && h.can("knowledge");
  const ocr = mode === "ocr";
  useVideoCaptions(media, showCaptions, timeline.data?.entries);
  const caption = entries.find(
    (a) => a.origin === "audio" && a.start <= position && a.end > position,
  );
  const current = Math.floor(position);
  const activeLabel = ocr
    ? t("Bildtext wird gespeichert …", "Saving on-screen text…")
    : plan?.mode === "audio"
      ? t("Transkription läuft …", "Transcribing…")
      : t("Bilder werden ausgewertet …", "Analyzing frames…");
  const pending = ocr
    ? t("Text wird lokal erkannt …", "Recognizing text locally…")
    : t("Ausschnitte lokal vorbereiten …", "Preparing excerpts locally…");
  const data = {
    rev: file.rev,
    mode,
    local,
    chat: h.cid,
    project: h.project?.id,
    ...(ocr
      ? { points }
      : mode === "frames"
        ? { model: chosen?.id, points, question }
        : { language }),
  };
  const spec = JSON.stringify(data);
  const canSubmit =
    mode === "audio"
      ? canHear
      : !!points.length && (ocr ? canOcr : canSee && !!question.trim());
  const download =
    h.can("export") &&
    obj.actions.includes("download") &&
    entries.some((a) => a.origin === "audio" && a.end != null);
  const attach = (el: HTMLMediaElement | null) => {
    media.current = el;
  };
  function jump(a: Obj) {
    if (media.current && loaded) media.current.currentTime = a.start;
    setPosition(a.start);
    setSelected(a.anchor);
    select?.(a.anchor);
  }
  function update(e: SyntheticEvent<HTMLMediaElement>) {
    setPosition(e.currentTarget.currentTime || 0);
  }
  useEffect(() => {
    if (!file.anchor || !loaded) return;
    const mark = timeline.data?.entries.find(
      (a: Obj) => a.anchor === file.anchor,
    );
    if (mark && media.current) {
      setSelected(mark.anchor);
      media.current.currentTime = mark.start;
      setPosition(mark.start);
    }
  }, [file, loaded, !!timeline.data]);
  useEffect(() => {
    const node = media.current;
    function stop() {
      node?.pause();
      request.current?.abort();
      review(undefined);
    }
    const visibility = () => {
      if (document.hidden) stop();
    };
    if (h.page !== "chat" || node?.closest("[hidden]")) stop();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", stop);
      node?.pause();
      request.current?.abort();
    };
  }, [h.page, h.docView, h.doc?.id, h.cid, h.mobile]);
  useEffect(() => {
    review(undefined);
    report("");
    return () => request.current?.abort();
  }, [spec, canEdit, canHear, canSee, canOcr]);
  function toggle(next: string) {
    setMode(mode === next ? "" : next);
    review(undefined);
  }
  async function submit(confirm = false) {
    if (request.current || !canSubmit || !canEdit) return;
    const abort = new AbortController();
    request.current = abort;
    working(confirm ? "run" : "preview");
    report("");
    try {
      if (confirm) {
        const result = await call<Obj>(
          path + "/run",
          "POST",
          {
            ...data,
            approval: plan?.approval,
            consent: true,
            ...(ocr
              ? { readings: plan?.parts.map((part: Obj) => part.text) }
              : {}),
          },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        review(undefined);
        await invalidate(base, "items", "knowledge");
        if (abort.signal.aborted) return;
        setMode("");
        setPoints([]);
        const mark = result.entries.find(
          (a: Obj) =>
            a.origin === mode && (mode === "audio" || points.includes(a.start)),
        );
        if (mark) jump(mark);
        good(
          t("Zeitmarken gespeichert", "Markers saved") + " · " + result.changed,
        );
      } else {
        const preview = await call<Obj>(
          path + "/preview",
          "POST",
          data,
          abort.signal,
        );
        if (!abort.signal.aborted) review(preview);
      }
    } catch (e) {
      review(undefined);
      if (!abort.signal.aborted) report((e as Error).message);
    } finally {
      request.current = null;
      working("");
    }
  }
  function cancel() {
    request.current?.abort();
    review(undefined);
    report(
      ocr
        ? t(
            "Lokale Texterkennung abgebrochen.",
            "Local text recognition cancelled.",
          )
        : busy === "run"
          ? t(
              "Abgebrochen. Bereits übertragene Ausschnitte können Kosten verursacht haben.",
              "Stopped. Excerpts already sent may incur charges.",
            )
          : t("Vorschau abgebrochen.", "Preview cancelled."),
    );
  }
  const props = {
    controls: true,
    preload: "metadata",
    src,
    onLoadedMetadata: () => {
      setLoaded(true);
      setDuration(media.current?.duration || 0);
    },
    onDurationChange: () => setDuration(media.current?.duration || 0),
    onTimeUpdate: update,
    onSeeked: update,
    onError: () => setPlaybackError(true),
  };
  return (
    <section
      className="avTimeline"
      aria-label={t("Medienzeitleiste", "Media timeline")}
    >
      <div className="avPlayer">
        {video ? (
          <video playsInline ref={attach} {...props} />
        ) : (
          <audio ref={attach} {...props} />
        )}
        {playbackError && (
          <Issue
            error={t(
              "Der Browser kann diese Datei nicht abspielen.",
              "The browser cannot play this file.",
            )}
          />
        )}
        {loaded && !playbackError && (
          <MediaTrack
            entries={entries}
            media={media}
            position={position}
            duration={duration}
            jump={jump}
            showCaptions={showCaptions}
            toggleCaptions={() => setCaptions(!showCaptions)}
          />
        )}
        {caption &&
          showCaptions &&
          (!video || typeof VTTCue !== "function") && (
            <p className="avCurrent">{caption.text}</p>
          )}
      </div>
      {timeline.isLoading && <Busy />}
      {timeline.error && (
        <Issue error={timeline.error} retry={() => void timeline.refetch()} />
      )}
      {canEdit && (
        <>
          {!busy && !plan && (
            <div className="avRow">
              {canHear && (
                <button
                  aria-pressed={mode === "audio"}
                  onClick={() => toggle("audio")}
                >
                  <Captions />
                  {t("Transkribieren", "Transcribe")}
                </button>
              )}
              {canSee && (
                <button
                  aria-pressed={mode === "frames"}
                  onClick={() => toggle("frames")}
                >
                  <Camera />
                  {t("Standbilder untersuchen", "Analyze frames")}
                </button>
              )}
              {canOcr && (
                <button aria-pressed={ocr} onClick={() => toggle("ocr")}>
                  <ScanText />
                  {t("Bildtext erkennen", "Read on-screen text")}
                </button>
              )}
            </div>
          )}
          {!canHear && h.can("voice") && (
            <small>
              {local && service?.external
                ? t(
                    "Nur lokal. Der Sprachdienst ist extern.",
                    "Local only. The speech service is external.",
                  )
                : t(
                    "Für ein Transkript ist ein freigegebener Sprachdienst nötig.",
                    "Transcription requires an enabled speech service.",
                  )}
            </small>
          )}
          {video && h.can("chat") && !canSee && (
            <small>
              {t(
                "Für Standbilder ist ein freigegebenes Bildmodell mit Chat Completions nötig.",
                "Frame analysis requires a permitted vision model with Chat Completions.",
              )}
            </small>
          )}
          {mode && !busy && !plan && (
            <div className="avForm">
              {mode === "audio" ? (
                <>
                  <p>
                    {t(
                      "Bis 10 Minuten. Die Zeitmarken entsprechen Abschnitten von 30 Sekunden. An den Schnittstellen können Wörter fehlen.",
                      "Up to 10 minutes. Markers identify 30-second segments. Words at segment boundaries may be missed.",
                    )}
                  </p>
                  <Field label={t("Gesprochene Sprache", "Spoken language")}>
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                    >
                      <option value="auto">
                        {t("Automatisch erkennen", "Detect automatically")}
                      </option>
                      <option value="de">Deutsch</option>
                      <option value="en">English</option>
                    </select>
                  </Field>
                </>
              ) : (
                <>
                  <p>
                    {ocr
                      ? t(
                          "Zur gewünschten Stelle springen und bis zu sechs Standbilder markieren. Der lokale Dokumentendienst erkennt deutschen und englischen Text. Die Ergebnisse vor dem Speichern prüfen.",
                          "Seek to a position and mark up to six still frames. The local document worker recognizes German and English text. Review the results before saving.",
                        )
                      : t(
                          "Im Video zur gewünschten Stelle springen. Bis zu sechs Standbilder einzeln beschreiben lassen.",
                          "Seek to a position in the video. Analyze up to six still frames individually.",
                        )}
                  </p>
                  <div className="avRow">
                    <button
                      disabled={
                        !loaded ||
                        points.includes(current) ||
                        points.length >= frames ||
                        current >= 36000
                      }
                      onClick={() =>
                        setPoints([...points, current].sort((a, b) => a - b))
                      }
                    >
                      <Clock />
                      {time(current)} {t("markieren", "mark")}
                    </button>
                    {points.map((value) => (
                      <span className="avStamp" key={value}>
                        {time(value)}
                        <Icon
                          label={t("Entfernen", "Remove") + " " + time(value)}
                          onClick={() =>
                            setPoints(points.filter((v) => v !== value))
                          }
                        >
                          <X />
                        </Icon>
                      </span>
                    ))}
                  </div>
                  {!ocr && (
                    <>
                      <Field label={t("Bildmodell", "Vision model")}>
                        <select
                          value={chosen?.id || ""}
                          onChange={(e) => setModel(e.target.value)}
                        >
                          {models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} · {m.provider}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field
                        label={t(
                          "Frage pro Standbild",
                          "Question for each frame",
                        )}
                      >
                        <textarea
                          rows={2}
                          maxLength={320}
                          value={question}
                          onChange={(e) => setQuestion(e.target.value)}
                        />
                      </Field>
                    </>
                  )}
                </>
              )}
              <button disabled={!canSubmit} onClick={() => void submit()}>
                {ocr
                  ? t("Text lokal erkennen", "Recognize text locally")
                  : t("Versand prüfen", "Review transfer")}
              </button>
            </div>
          )}
          {busy ? (
            <div className="avRow">
              <Busy text={busy === "run" ? activeLabel : pending} />
              <button onClick={cancel}>{t("Abbrechen", "Cancel")}</button>
            </div>
          ) : (
            plan && (
              <Review
                plan={plan}
                accept={() => void submit(true)}
                back={() => review(undefined)}
              />
            )
          )}
          {error && <Issue error={error} />}
        </>
      )}
      {!!entries.length && (
        <>
          <div className="avRow">
            <strong>
              {t("Zeitmarken", "Markers")} · {entries.length}
            </strong>
            {download && (
              <Action
                onRun={() => save(path + ".vtt" + version, file.name + ".vtt")}
              >
                <Download />
                {t("Untertitel", "Subtitles")} (.vtt)
              </Action>
            )}
          </div>
          <small>
            {t(
              "Automatisch erzeugte Inhalte. Zeitangaben für Sprache beziehen sich auf den jeweiligen Abschnitt.",
              "Automatically generated. Speech timestamps identify the corresponding segment.",
            )}
          </small>
          <Markers
            key={file.anchor}
            entries={entries}
            position={position}
            selected={selected}
            jump={jump}
            attach={
              h.can("chat") && obj.actions.includes("use")
                ? () =>
                    h.attach({
                      id: file.id,
                      name: file.name,
                      rev: file.rev,
                      anchor: selected,
                    })
                : undefined
            }
          />
        </>
      )}
    </section>
  );
}

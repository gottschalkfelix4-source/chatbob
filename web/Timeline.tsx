import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Captions, Camera, Check, Clock, Download, X } from "lucide-react";
import {
  type Item,
  type Obj,
  type Ref,
  call,
  good,
  invalidate,
  save,
  size,
  t,
  url,
  useData,
} from "./api";
import { useHub } from "./state";
import { Action, Busy, Field, Icon, Issue } from "./ui";
import "./timeline.css";

function time(value: number) {
  const n = Math.floor(value);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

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
  const cost = plan.budget.cost;
  return (
    <section
      className="avReview"
      aria-label={t("Übermittlung prüfen", "Review transfer")}
    >
      <strong>{t("Übermittlung prüfen", "Review transfer")}</strong>
      <p>
        {plan.file} · v{plan.rev} ·{" "}
        {audio
          ? t("Nur Tonspur als WAV", "Audio track as WAV only")
          : t("Nur Standbilder und Frage", "Selected frames and question only")}
      </p>
      <p>
        {plan.provider} · {plan.model} ·{" "}
        <strong>
          {plan.external ? t("Extern", "External") : t("Intern", "Internal")}
        </strong>
      </p>
      <code>{plan.endpoint}</code>
      {!audio && (
        <>
          <p>{plan.question}</p>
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
              </figure>
            ))}
          </div>
          <details>
            <summary>
              {t("Anweisung an das Modell", "Model instructions")}
            </summary>
            <p>{plan.instruction}</p>
          </details>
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
      <p>
        {plan.calls}{" "}
        {plan.calls === 1
          ? t("Anfrage", "request")
          : t("Anfragen nacheinander", "sequential requests")}{" "}
        ·{" "}
        {cost == null
          ? t("Preis unbekannt", "Price unknown")
          : t("Geschätzt ", "Estimated ") +
            Number(cost.toFixed(7)) +
            " " +
            plan.currency}
      </p>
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
          {t("Senden und speichern", "Send and save")}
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
  const activeRow = useRef<HTMLLIElement | null>(null),
    media = useRef<HTMLMediaElement | null>(null),
    request = useRef<AbortController | null>(null);
  const [position, setPosition] = useState(0),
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
  const canSee = video && !!chosen;
  const caption = entries.find(
    (a) => a.origin === "audio" && a.start <= position && a.end > position,
  );
  const current = Math.floor(position);
  const activeLabel =
    plan?.mode === "audio"
      ? t("Transkription läuft …", "Transcribing…")
      : t("Bilder werden ausgewertet …", "Analyzing frames…");
  const pending = t(
    "Ausschnitte lokal vorbereiten …",
    "Preparing excerpts locally…",
  );
  const data = {
    rev: file.rev,
    mode,
    local,
    chat: h.cid,
    project: h.project?.id,
    ...(mode === "frames"
      ? { model: chosen?.id, points, question }
      : { language }),
  };
  const spec = JSON.stringify(data);
  const canSubmit =
    mode === "audio" ? canHear : canSee && !!points.length && !!question.trim();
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
  }, [file.anchor, loaded, !!timeline.data]);
  useEffect(() => {
    if (file.anchor && file.anchor === selected && timeline.data)
      activeRow.current?.scrollIntoView({ block: "nearest" });
  }, [file.anchor, selected, !!timeline.data]);
  useEffect(() => {
    review(undefined);
    report("");
    return () => request.current?.abort();
  }, [spec, canEdit, canHear, canSee]);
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
          { ...data, approval: plan?.approval, consent: true },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        review(undefined);
        setMode("");
        setPoints([]);
        await invalidate(base, "items", "knowledge");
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
      busy === "run"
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
    onLoadedMetadata: () => setLoaded(true),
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
        {caption && <p className="avCurrent">{caption.text}</p>}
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
                    {t(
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
                    label={t("Frage pro Standbild", "Question for each frame")}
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
              <button disabled={!canSubmit} onClick={() => void submit()}>
                {t("Versand prüfen", "Review transfer")}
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
          <ol className="avMarks">
            {entries.map((a) => (
              <li
                key={a.anchor}
                ref={a.anchor === selected ? activeRow : undefined}
                className={a.anchor === selected ? "chosen" : ""}
              >
                <button
                  onClick={() => jump(a)}
                  aria-current={a.anchor === selected ? "true" : undefined}
                >
                  {a.origin === "audio" ? <Captions /> : <Camera />}
                  {time(a.start)}
                  {a.origin === "audio" && a.end != null
                    ? " – " + time(a.end)
                    : ""}
                </button>
                <p>{a.text}</p>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

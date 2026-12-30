import { useEffect, useRef, useState } from "react";
import { call, lang, t } from "./api";
import { type speechTargets, samples, sameWords } from "./speechProbe";
import { Field, Issue, Modal } from "./ui";

type Targets = NonNullable<ReturnType<typeof speechTargets>>;
type Result = {
  blob: Blob;
  ms: number;
  reading?: { text: string; ms: number };
};

function AudioSample({ blob }: { blob: Blob }) {
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = player.current!;
    const src = URL.createObjectURL(blob);
    audio.src = src;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(src);
    };
  }, [blob]);
  return (
    <audio
      controls
      ref={player}
      style={{ width: "100%" }}
      aria-label={t("Erzeugte Hörprobe", "Generated sample")}
    />
  );
}

function SpeechCheck({
  targets,
  close,
}: {
  targets: Targets;
  close: () => void;
}) {
  const [language, choose] = useState<keyof typeof samples>(
    lang === "en" ? "en" : "de",
  );
  const [result, show] = useState<Result>();
  const [error, fail] = useState<unknown>();
  const [busy, wait] = useState(false);
  const request = useRef<AbortController | null>(null);
  const sample = samples[language];
  const { engine } = targets;
  useEffect(() => () => request.current?.abort(), []);
  const reset = () => {
    request.current?.abort();
    request.current = null;
    wait(false);
    show(undefined);
    fail(undefined);
  };
  async function check() {
    if (request.current) return;
    reset();
    const ctrl = new AbortController();
    request.current = ctrl;
    wait(true);
    try {
      const start = performance.now();
      const blob = await call<Blob>(
        "voice/tts",
        "POST",
        { ...targets.tts, ...sample },
        ctrl.signal,
        true,
      );
      if (ctrl.signal.aborted) return;
      const audio = { blob, ms: Math.round(performance.now() - start) };
      show(audio);
      const data = new FormData();
      data.append("scope", JSON.stringify(targets.stt));
      data.append("language", language);
      data.append("file", blob, "sample.wav");
      const sent = performance.now();
      const { text } = await call<{ text: string }>(
        "voice/stt",
        "POST",
        data,
        ctrl.signal,
      );
      if (!ctrl.signal.aborted)
        show({
          ...audio,
          reading: { text, ms: Math.round(performance.now() - sent) },
        });
    } catch (e) {
      if (!ctrl.signal.aborted) fail(e);
    } finally {
      if (request.current === ctrl) {
        request.current = null;
        wait(false);
      }
    }
  }
  const reading = result?.reading;
  return (
    <Modal
      title={t("Sprachdienste prüfen", "Test speech services")}
      close={close}
    >
      <div className="stack">
        <p>
          {t(
            "eSpeak NG liest den Beispielsatz vor. Der Erkennungsdienst überträgt das erzeugte Audio wieder in Text. Das Mikrofon bleibt aus.",
            "eSpeak NG reads a sample sentence. The recognition service transcribes the generated audio. The microphone stays off.",
          )}
        </p>
        <code>
          {engine.name} · {engine.url}
        </code>
        <Field label={t("Sprache der Hörprobe", "Sample language")}>
          <select
            value={language}
            disabled={busy}
            onChange={(e) => {
              reset();
              choose(e.target.value === "en" ? "en" : "de");
            }}
          >
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>
        </Field>
        <div>
          <strong>{t("Beispielsatz", "Sample sentence")}</strong>
          <p lang={language}>{sample.text}</p>
        </div>
        <small>
          {t(
            "Zwei lokale Dienstaufrufe zählen zum Sprachkontingent. Die Wiedergabe startest du selbst.",
            "Two local service calls count toward the voice quota. Playback starts only when you press play.",
          )}
        </small>
        <div role="status" className="stack tight">
          {busy && (
            <span>
              {result
                ? engine.name + t(" erkennt den Satz …", " is transcribing …")
                : t(
                    "eSpeak NG erzeugt die Hörprobe …",
                    "eSpeak NG is generating the sample …",
                  )}
            </span>
          )}
          {result && (
            <small>
              {t("Sprachausgabe", "Speech synthesis")} · {result.ms} ms
            </small>
          )}
          {reading && (
            <div>
              <strong>
                {t("Erkannter Text", "Transcription")} · {reading.ms} ms
              </strong>
              <p lang={language} style={{ overflowWrap: "anywhere" }}>
                {reading.text}
              </p>
              <span>
                {!reading.text.trim()
                  ? t("Kein Text erkannt.", "No words recognized.")
                  : sameWords(sample.text, reading.text)
                    ? t("Alle Wörter stimmen überein.", "All words match.")
                    : t(
                        "Die Wortfolge weicht vom Beispielsatz ab.",
                        "The words differ from the sample.",
                      )}
              </span>
            </div>
          )}
        </div>
        {result && <AudioSample blob={result.blob} />}
        {!!error && (
          <div>
            <strong>
              {result
                ? t("Spracherkennung fehlgeschlagen", "Transcription failed")
                : t("Sprachausgabe fehlgeschlagen", "Speech synthesis failed")}
            </strong>
            <Issue error={error} />
          </div>
        )}
        <div className="row wrap">
          <button
            type="button"
            className={busy ? "" : "primary"}
            onClick={busy ? reset : check}
          >
            {busy
              ? t("Abbrechen", "Cancel")
              : result || error
                ? t("Erneut prüfen", "Test again")
                : t(
                    "Hörprobe und Erkennung starten",
                    "Generate and transcribe sample",
                  )}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function LocalSpeech({ targets }: { targets: Targets }) {
  const [open, toggle] = useState(false);
  return (
    <>
      <button type="button" onClick={() => toggle(true)}>
        {t("Sprachdienste prüfen", "Test speech services")}
      </button>
      {open && <SpeechCheck targets={targets} close={() => toggle(false)} />}
    </>
  );
}

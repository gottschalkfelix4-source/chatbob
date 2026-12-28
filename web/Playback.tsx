import type { Msg } from "./api";
import { t } from "./api";
import { readableSpeech } from "./audioGate";

export default function Playback({ m }: { m: Msg }) {
  const spoken = Array.from(m.meta.realtime ? m.text : readableSpeech(m.text));
  const n = Math.min(
    spoken.length,
    Math.max(0, Math.floor(Number(m.meta.heard) || 0)),
  );
  const played = spoken.slice(0, n).join("").trim();
  const remaining = spoken.slice(n).join("").trim();
  return (
    <details className="expand playbackNotes">
      <summary>
        {t(
          "Wiedergabe unterbrochen · ca. " + n + " Zeichen abgespielt",
          "Playback interrupted · about " + n + " characters played",
        )}
      </summary>
      <small>
        {t(
          "Schätzung aus dem Wiedergabefortschritt. Übersprungene Inhalte wie Code bleiben oben im Chat.",
          "Estimated from playback progress. Skipped content such as code remains in the full reply above.",
        )}
      </small>
      <strong>{t("Abgespielt", "Played")}</strong>
      <p>{played || t("Noch kein Text", "None yet")}</p>
      {remaining && (
        <>
          <strong>
            {t("Nur als Text erzeugt", "Generated but not played")}
          </strong>
          <p>{remaining}</p>
        </>
      )}
    </details>
  );
}

import { t } from "./api";
import type { MicrophoneLimit } from "./voiceSafety";

export const stoppedNotice = () =>
  t(
    "Mikrofon automatisch ausgeschaltet. Du kannst die Spracheingabe jederzeit neu starten.",
    "Microphone switched off automatically. Start voice input again whenever you’re ready.",
  );

export function VoiceTimeout({
  seconds,
  limit,
}: {
  seconds: number;
  limit?: MicrophoneLimit;
}) {
  if (!seconds || !limit) return null;
  return (
    <div className="voiceTimeout">
      <span>
        <span aria-live="polite">
          {t("Mikrofon schaltet sich aus", "Microphone turning off")}
        </span>{" "}
        <time aria-live="off">{seconds} s</time>
      </span>
      <button type="button" onClick={() => limit.activity(true)}>
        {t("Mehr Zeit", "More time")}
      </button>
    </div>
  );
}

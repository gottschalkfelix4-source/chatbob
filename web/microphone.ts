import { t } from "./api";

/** Browser device identifiers must not enter profile sync, exports or upstream requests. */
const key = (user: string) => "bob.microphone." + user;
export function chosenMicrophone(user: string) {
  try {
    return localStorage.getItem(key(user)) || "";
  } catch {
    return "";
  }
}
export function saveMicrophone(user: string, device: string) {
  if (device) localStorage.setItem(key(user), device);
  else localStorage.removeItem(key(user));
}
export function microphoneConstraints(
  user: string,
  useDefault = false,
): MediaStreamConstraints {
  const device = useDefault ? "" : chosenMicrophone(user);
  return {
    audio: {
      deviceId: device ? { exact: device } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  };
}

export class MissingMicrophone extends Error {}

type Policy = { allowsFeature?: (feature: string) => boolean };

// Only called from a requested voice session. Device enumeration is often empty
// before permission, so it must never be used to reject the first start.
export function captureContext() {
  if (!window.isSecureContext)
    throw Error(
      t(
        "Mikrofonzugriff erfordert HTTPS oder localhost. Öffne Chatbob über die vertrauenswürdige HTTPS-Adresse. Eine lokale IP über HTTP reicht nicht.",
        "Microphone access requires HTTPS or localhost. Open Chatbob at its trusted HTTPS address. A local IP over HTTP is insufficient.",
      ),
    );
  const page = document as Document & {
    permissionsPolicy?: Policy;
    featurePolicy?: Policy;
  };
  if (
    (page.permissionsPolicy ?? page.featurePolicy)?.allowsFeature?.(
      "microphone",
    ) === false
  )
    throw Error(
      t(
        "Die Website-Richtlinie sperrt das Mikrofon. Öffne Chatbob direkt oder lass die Mikrofonfreigabe am Proxy prüfen.",
        "Site policy blocks the microphone. Open Chatbob directly or check microphone permissions at the proxy.",
      ),
    );
  if (typeof navigator.mediaDevices?.getUserMedia !== "function")
    throw Error(
      t(
        "Dieser Browser stellt keinen Mikrofonzugriff bereit. Öffne Chatbob in einem aktuellen Browser.",
        "Microphone capture is unavailable in this browser. Open Chatbob in an up-to-date browser.",
      ),
    );
  if (
    typeof AudioContext === "undefined" ||
    typeof AudioWorkletNode === "undefined"
  )
    throw Error(
      t(
        "Dieser Browser unterstützt keine Audioaufnahme per AudioWorklet.",
        "This browser does not support AudioWorklet capture.",
      ),
    );
  try {
    return new AudioContext();
  } catch {
    throw Error(
      t(
        "Audio konnte nicht gestartet werden. Schließe andere Audioanwendungen und versuche es erneut.",
        "Could not start audio. Close other audio applications and try again.",
      ),
    );
  }
}

function captureFailure(e: unknown, selected: boolean) {
  switch ((e as Error)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return Error(
        t(
          "Mikrofon gesperrt. Erlaube den Zugriff in den Website-Einstellungen und prüfe die Mikrofonfreigabe für den Browser im Betriebssystem.",
          "Microphone blocked. Allow it in site settings and check your operating system’s microphone permission for this browser.",
        ),
      );
    case "NotReadableError":
    case "AbortError":
      return Error(
        t(
          "Mikrofon belegt oder getrennt. Schließe andere Aufnahmeprogramme und prüfe die Verbindung.",
          "Microphone busy or disconnected. Close other recording applications and check the connection.",
        ),
      );
    case "NotFoundError":
    case "OverconstrainedError":
      return selected
        ? new MissingMicrophone(
            t(
              "Das gewählte Mikrofon ist nicht verfügbar. Unter Einstellungen → Sprache kannst du es wechseln.",
              "Your chosen microphone is unavailable. You can change it under Settings → Voice.",
            ),
          )
        : Error(
            t(
              "Kein Mikrofon gefunden. Schließe ein Eingabegerät an und prüfe den Systemstandard.",
              "No microphone found. Connect an input device and check the system default.",
            ),
          );
    default:
      return Error(
        t(
          "Mikrofon konnte nicht geöffnet werden. Prüfe Gerät und Freigabe.",
          "Could not open the microphone. Check the device and permissions.",
        ),
      );
  }
}

// The browser permission request itself cannot be cancelled. Hand off a stream
// synchronously or release it immediately if this session is no longer active.
export async function connectMicrophone(
  context: AudioContext,
  user: string,
  useDefault: boolean,
  active: () => boolean,
  fail: (error: Error) => void,
) {
  const deadline = window.setTimeout(() => {
    if (active())
      fail(
        Error(
          t(
            "Audio startet nicht. Prüfe, ob der Browser die Audiowiedergabe auf dieser Website erlaubt.",
            "Audio failed to start. Check whether your browser allows audio playback on this site.",
          ),
        ),
      );
  }, 10000);
  try {
    await context.resume();
    if (!active()) return;
    await context.audioWorklet.addModule(
      new URL("./capture.js", document.baseURI).href,
    );
  } catch {
    throw Error(
      t(
        "Audiomodul konnte nicht geladen werden. Lade die Seite neu und prüfe die Proxy-Konfiguration für capture.js.",
        "Could not load the audio module. Reload the page and check the proxy configuration for capture.js.",
      ),
    );
  } finally {
    clearTimeout(deadline);
  }
  if (!active()) return;
  const constraints = microphoneConstraints(user, useDefault);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    throw captureFailure(
      e,
      !!(constraints.audio as MediaTrackConstraints).deviceId,
    );
  }
  const track = stream.getAudioTracks()[0];
  if (
    !active() ||
    !track ||
    track.readyState !== "live" ||
    context.state !== "running"
  ) {
    stream.getTracks().forEach((x) => x.stop());
    if (active())
      throw Error(
        t(
          "Audioaufnahme unterbrochen. Bitte das Mikrofon prüfen und neu starten.",
          "Audio capture interrupted. Check your microphone and restart.",
        ),
      );
    return;
  }
  track.onended = () =>
    fail(Error(t("Mikrofon getrennt.", "Microphone disconnected.")));
  context.onstatechange = () => {
    if (active() && context.state !== "running")
      fail(
        Error(
          t(
            "Der Browser hat die Aufnahme angehalten. Starte den Sprachmodus bei Bedarf neu.",
            "The browser suspended capture. Restart voice mode when ready.",
          ),
        ),
      );
  };
  return stream;
}

// The worklet delivers 20 ms frames. High-rate interfaces must fit the
// server's 6 MiB, 96 kHz limits even for the full 50-second recording.
export const captureRate = (rate: number) => Math.min(48000, rate);
export function captureFrame(samples: Float32Array, rate: number) {
  if (rate <= 48000) return samples;
  const frame = new Float32Array(
    Math.round((samples.length * captureRate(rate)) / rate),
  );
  const stride = samples.length / frame.length;
  for (let i = 0; i < frame.length; i++) {
    const from = i * stride,
      to = (i + 1) * stride;
    let value = 0;
    for (let j = Math.floor(from); j < to && j < samples.length; j++)
      value += samples[j] * (Math.min(to, j + 1) - Math.max(j, from));
    frame[i] = value / stride;
  }
  return frame;
}

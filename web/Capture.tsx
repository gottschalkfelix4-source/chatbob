import { useLayoutEffect, useRef, useState } from "react";
import {
  Camera,
  Image as Photo,
  Monitor,
  Paperclip,
  Square,
} from "lucide-react";
import { size, t, type Model, type Obj } from "./api";
import { useHub } from "./state";
import { Field, Issue, Modal } from "./ui";
import "./capture.css";

type Step = "intro" | "connecting" | "preview" | "converting" | "review";
type Shot = { file: File; url: string; width: number; height: number };
type Controller = { setFocusBehavior: (mode: "no-focus-change") => void };

function displayOptions(): DisplayMediaStreamOptions {
  const options: DisplayMediaStreamOptions & { controller?: Controller } = {
    audio: false,
    video: {
      frameRate: { ideal: 3, max: 5 },
      width: { ideal: 1280, max: 1920 },
      height: { ideal: 720, max: 1080 },
    },
  };
  // Where supported, keep the controls in focus instead of switching to the
  // captured tab. The user must still select the source in the browser chooser.
  const Controller = (
    window as unknown as { CaptureController?: new () => Controller }
  ).CaptureController;
  if (Controller) {
    try {
      const controller = new Controller();
      controller.setFocusBehavior("no-focus-change");
      options.controller = controller;
    } catch {
      /* The browser's own focus behavior still applies. */
    }
  }
  return options;
}
function release(media: MediaStream | null) {
  for (const track of media?.getTracks() || []) {
    track.onended = null;
    track.onmute = null;
    track.onunmute = null;
    track.stop();
  }
}
function supports(m: Model) {
  return (
    m.protocol === "chat" && ["tested", "manual"].includes(m.caps.vision?.state)
  );
}
function message(e: unknown) {
  switch ((e as Error).name) {
    case "NotAllowedError":
    case "SecurityError":
      return t(
        "Freigabe abgelehnt. Prüfe die Website- und Systemberechtigungen oder wähle ein Bild.",
        "Permission denied. Check site and system permissions or choose a picture.",
      );
    case "NotReadableError":
      return t(
        "Die Quelle ist belegt oder nicht lesbar.",
        "The source is busy or unavailable.",
      );
    case "NotFoundError":
      return t("Keine passende Quelle gefunden.", "No suitable source found.");
    case "AbortError":
      return t("Auswahl abgebrochen.", "Selection cancelled.");
    default:
      return t(
        "Vorschau nicht möglich. Wähle eine einzelne PNG-, JPEG- oder WebP-Datei.",
        "Preview unavailable. Choose a single PNG, JPEG or WebP file.",
      );
  }
}

export default function Capture({
  d,
  type = d.type,
}: {
  d: Obj;
  type?: "screen" | "camera";
}) {
  const h = useHub(),
    screen = type === "screen";
  const [stage, set] = useState<Step>("intro"),
    [error, err] = useState(""),
    [name, label] = useState("");
  const [facing, choose] = useState("environment"),
    [ready, canTake] = useState(false),
    [shot, show] = useState<Shot>();
  const video = useRef<HTMLVideoElement>(null),
    input = useRef<HTMLInputElement>(null);
  const stream = useRef<MediaStream | null>(null),
    epoch = useRef(0),
    blob = useRef("");
  const context = JSON.stringify([
    h.user.id,
    h.page,
    h.cid,
    h.leaf,
    h.project?.id,
    h.local,
    h.temp,
    type,
  ]);
  const initial = useRef(context);
  const allowed =
    h.can("upload") && h.can("chat") && initial.current === context;
  const models = h.catalog.models.filter((m) => h.models.includes(m.id));
  const compatible = h.catalog.models.filter(
    (m) => supports(m) && !(h.local && m.external),
  );
  const eligible =
    allowed &&
    models.length > 0 &&
    models.length === h.models.length &&
    models.every((m) => compatible.includes(m));
  const active = stage === "connecting" || stage === "preview";
  const supported = !!(
    isSecureContext &&
    (screen
      ? navigator.mediaDevices?.getDisplayMedia
      : navigator.mediaDevices?.getUserMedia)
  );
  const title = screen
    ? t("Bildschirmfreigabe", "Screen sharing")
    : t("Kameravorschau", "Camera preview");
  function clear() {
    ++epoch.current;
    release(stream.current);
    stream.current = null;
    if (video.current) {
      video.current.pause();
      video.current.srcObject = null;
    }
    if (blob.current) {
      URL.revokeObjectURL(blob.current);
      blob.current = "";
    }
  }
  function stop(reason = "") {
    clear();
    canTake(false);
    show(undefined);
    set("intro");
    label("");
    err(reason);
  }
  function close() {
    clear();
    h.close();
  }
  useLayoutEffect(() => {
    function hide() {
      if (document.hidden)
        stop(
          t("Vorschau beim Verlassen beendet.", "Preview stopped while away."),
        );
    }
    function leave() {
      stop();
    }
    window.addEventListener("bob:hangup", leave);
    window.addEventListener("pagehide", leave);
    window.addEventListener("offline", leave);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("bob:hangup", leave);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("offline", leave);
      document.removeEventListener("visibilitychange", hide);
      clear();
    };
  }, []);
  useLayoutEffect(() => {
    if (!allowed) close();
  }, [allowed]);

  async function begin() {
    if (!supported || !allowed || active || document.hidden) return;
    stop();
    set("connecting");
    const ticket = epoch.current;
    try {
      const media = screen
        ? await navigator.mediaDevices.getDisplayMedia(displayOptions())
        : await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facing },
              width: { ideal: 1600, max: 1920 },
              height: { ideal: 900, max: 1080 },
              frameRate: { ideal: 10, max: 15 },
            },
            audio: false,
          });
      if (ticket !== epoch.current || !video.current || document.hidden) {
        release(media);
        return;
      }
      stream.current = media;
      for (const track of media.getAudioTracks()) track.stop();
      const source = media.getVideoTracks()[0];
      if (!source || source.readyState !== "live")
        throw new DOMException("Source unavailable", "NotFoundError");
      const ended = () => {
        if (ticket === epoch.current)
          stop(
            t(
              "Quelle getrennt. Für eine neue Vorschau erneut freigeben.",
              "Source disconnected. Allow a new preview to resume.",
            ),
          );
      };
      source.onended = ended;
      source.onmute = () => {
        if (ticket === epoch.current) canTake(false);
      };
      source.onunmute = () => {
        if (ticket === epoch.current) canTake(true);
      };
      label(
        source.label ||
          (screen
            ? t("Gewählter Bildschirmbereich", "Selected display surface")
            : t("Kamera", "Camera")),
      );
      set("preview");
      video.current.srcObject = media;
      await video.current.play();
      if (ticket === epoch.current && source.readyState === "live")
        canTake(!source.muted);
    } catch (e) {
      if (ticket === epoch.current) stop(message(e));
    }
  }

  async function frame(
    source: HTMLVideoElement | HTMLImageElement,
    width: number,
    height: number,
    ticket: number,
  ) {
    if (!width || !height || width * height > 32_000_000) throw Error("Size");
    const factor = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * factor));
    canvas.height = Math.max(1, Math.round(height * factor));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw Error("Canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    // Freeze one frame, then tear down the media source before encoding it.
    release(stream.current);
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    set("converting");
    const data = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.91),
    );
    if (ticket !== epoch.current) return;
    if (!data || data.size > 5 * 1024 * 1024 || data.type !== "image/jpeg")
      throw Error("Encoding");
    const file = new File([data], screen ? "Bildschirmfoto.jpg" : "Foto.jpg", {
      type: data.type,
    });
    blob.current = URL.createObjectURL(file);
    show({
      file,
      url: blob.current,
      width: canvas.width,
      height: canvas.height,
    });
    set("review");
  }
  function take() {
    const source = video.current,
      track = stream.current?.getVideoTracks()[0];
    if (
      !ready ||
      !source ||
      !track ||
      track.muted ||
      track.readyState !== "live" ||
      document.hidden
    )
      return;
    const ticket = epoch.current;
    canTake(false);
    void frame(source, source.videoWidth, source.videoHeight, ticket).catch(
      (e) => {
        if (ticket === epoch.current) stop(message(e));
      },
    );
  }
  async function filePreview(file: File) {
    stop();
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 16 * 1024 * 1024
    ) {
      err(
        t(
          "PNG, JPEG oder WebP bis 16 MiB auswählen.",
          "Choose PNG, JPEG or WebP up to 16 MiB.",
        ),
      );
      return;
    }
    set("converting");
    label(file.name);
    const image = new Image(),
      src = URL.createObjectURL(file),
      ticket = epoch.current;
    try {
      image.src = src;
      await image.decode();
      if (ticket === epoch.current && !document.hidden)
        await frame(image, image.naturalWidth, image.naturalHeight, ticket);
    } catch (e) {
      if (ticket === epoch.current) stop(message(e));
    } finally {
      URL.revokeObjectURL(src);
    }
  }
  function attach() {
    if (
      !eligible ||
      !shot ||
      stage !== "review" ||
      !blob.current ||
      document.hidden
    )
      return;
    clear();
    d.receive([shot.file]);
    h.close();
  }

  return (
    <Modal title={title} close={close} size="medium captureDialog">
      {active && (
        <div className="captureStatus">
          <strong role="status">
            {stage === "connecting"
              ? t("Warte auf Freigabe", "Awaiting permission")
              : t("Lokale Vorschau aktiv", "Local preview active")}
          </strong>
          <button className="danger" type="button" onClick={() => stop()}>
            <Square />
            {t("Stopp", "Stop")}
          </button>
        </div>
      )}
      <div className="stack captureContent">
        {name && (
          <small className="captureLabel">
            {t("Quelle", "Source")} · {name}
          </small>
        )}
        <video
          ref={video}
          hidden={stage !== "preview"}
          aria-label={title}
          muted
          playsInline
        />
        {stage === "preview" && (
          <>
            <p>
              {t(
                "Die Vorschau bleibt in diesem Tab. Ein Einzelbild beendet die Freigabe.",
                "The preview stays in this tab. Capturing a frame ends sharing.",
              )}
            </p>
            <button
              type="button"
              className="primary"
              disabled={!ready}
              onClick={take}
            >
              <Photo />
              {t("Einzelbild aufnehmen", "Capture frame")}
            </button>
          </>
        )}
        {stage === "converting" && (
          <p role="status">
            {t("Bild wird lokal vorbereitet …", "Preparing image locally…")}
          </p>
        )}
        {stage === "intro" && (
          <>
            <p>
              {screen
                ? t(
                    "Wähle ein Fenster, einen Tab oder einen Bildschirm. Blende vertrauliche Inhalte vorher aus.",
                    "Choose a window, tab or display. Hide private content first.",
                  )
                : t(
                    "Die Kamera zeigt eine lokale Vorschau. Das Mikrofon bleibt aus.",
                    "The camera shows a local preview. The microphone stays off.",
                  )}
            </p>
            <p>
              {t(
                "Kein Livestream verlässt deinen Browser. Ein Bild wird erst nach deiner Prüfung hochgeladen.",
                "No live stream leaves your browser. Only a reviewed image can be uploaded.",
              )}
            </p>
            {!screen && supported && (
              <Field label={t("Bevorzugte Kamera", "Preferred camera")}>
                <select value={facing} onChange={(e) => choose(e.target.value)}>
                  <option value="environment">
                    {t("Rückkamera", "Rear camera")}
                  </option>
                  <option value="user">
                    {t("Frontkamera", "Front camera")}
                  </option>
                </select>
              </Field>
            )}
            {!supported && (
              <Issue
                error={
                  isSecureContext
                    ? t(
                        "Diese Aufnahmefunktion ist im Browser nicht verfügbar.",
                        "Capture is unavailable in this browser.",
                      )
                    : t(
                        "Für die Vorschau HTTPS oder localhost verwenden.",
                        "Use HTTPS or localhost to preview.",
                      )
                }
              />
            )}
            {error && <Issue error={error} />}
            <div className="row wrap">
              {supported && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => void begin()}
                >
                  {screen ? <Monitor /> : <Camera />}
                  {screen
                    ? t("Bildschirm auswählen", "Choose display")
                    : t("Kamera starten", "Start camera")}
                </button>
              )}
              <button type="button" onClick={() => input.current?.click()}>
                <Photo />
                {t("Einzelbild auswählen", "Choose a picture")}
              </button>
            </div>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              ref={input}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void filePreview(file);
              }}
            />
          </>
        )}
        {stage === "review" && shot && (
          <>
            <img
              src={shot.url}
              alt={t("Ausgewähltes Einzelbild", "Selected frame")}
            />
            <small>
              {shot.width} × {shot.height} · JPEG · {size(shot.file.size)} ·{" "}
              {t("Freigabe beendet", "Sharing stopped")}
            </small>
            <p>
              {t(
                "Anhängen lädt nur dieses Bild zu Chatbob hoch. Das Modell erhält es erst mit deiner gesendeten Nachricht.",
                "Attaching uploads this image to Chatbob. The model receives it only when you send your message.",
              )}
            </p>
            {h.temp && (
              <small>{t("Temporärer Anhang", "Temporary attachment")}</small>
            )}
            {eligible &&
              models.map((m) => (
                <small className="captureLabel" key={m.id}>
                  {m.name} ·{" "}
                  {m.external ? t("Extern", "External") : t("Lokal", "Local")} ·{" "}
                  {m.target}
                </small>
              ))}
          </>
        )}
        {!active && !eligible && (
          <>
            <small>
              {t(
                "Zum Anhängen ist ein freigegebenes Chatmodell mit bestätigter Bildeingabe nötig.",
                "Attaching requires a permitted chat model with confirmed image input.",
              )}
            </small>
            {!!compatible.length && (
              <Field label={t("Bildfähiges Modell", "Vision model")}>
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) h.choose([e.target.value]);
                  }}
                >
                  <option value="">
                    {t("Modell auswählen", "Choose a model")}
                  </option>
                  {compatible.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.provider} ·{" "}
                      {m.external
                        ? t("Extern", "External")
                        : t("Lokal", "Local")}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        )}
        {stage === "review" && (
          <div className="row wrap end">
            <button type="button" onClick={() => stop()}>
              {t("Bild verwerfen", "Discard image")}
            </button>
            <button
              className="primary"
              type="button"
              disabled={!eligible}
              onClick={attach}
            >
              <Paperclip />
              {t("Bild anhängen", "Attach image")}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

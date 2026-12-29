import { LoaderCircle } from "lucide-react";
import { ApiError, t, url, type Item, type Obj } from "./api";
import "./fileUpload.css";

export type Stage = "inspect" | "extract" | "save";
export type UploadProgress = { progress?: number; phase?: Stage };

export function FileProgress({
  name,
  stage,
}: {
  name: string;
  stage: UploadProgress;
}) {
  const step =
    stage.phase === "extract"
      ? t("Lese Inhalte", "Reading contents")
      : stage.phase === "save"
        ? t("Speichere Version", "Saving version")
        : stage.phase === "inspect" || stage.progress === 100
          ? t("Prüfe Datei", "Checking file")
          : t("Lade hoch", "Uploading");
  return (
    <div className="fileProgress">
      <LoaderCircle aria-hidden className="spin" />
      <span className="ellipsis">{name}</span>
      <span role="status">{step}</span>
      {!stage.phase && stage.progress !== 100 && (
        <>
          <progress aria-label={name} value={stage.progress} max={100} />
          <small aria-hidden>{stage.progress ?? 0} %</small>
        </>
      )}
    </div>
  );
}

export function readyState(file: Item) {
  if (file.meta.type === "conversion")
    return t(
      "Original gespeichert · Import ausstehend",
      "Original saved · Import pending",
    );
  if (file.meta.ocrPending?.length)
    return t("Vorschau bereit · OCR ausstehend", "Preview ready · OCR pending");
  return file.meta.searchable
    ? t("Durchsuchbar", "Searchable")
    : t("Vorschau bereit", "Preview ready");
}

// XMLHttpRequest supplies byte-level upload events. Read NDJSON only up to the
// last complete newline: UTF-8 characters and JSON may span several chunks.
export function sendFile(
  req: XMLHttpRequest,
  data: FormData,
  owner: string,
  report: (update: UploadProgress) => void,
): Promise<Item> {
  return new Promise((resolve, reject) => {
    req.open("POST", url("files"));
    req.setRequestHeader("X-Chatbob", "1");
    req.setRequestHeader("X-Chatbob-Owner", owner);
    req.setRequestHeader("Accept", "application/x-ndjson");
    let offset = 0;
    let terminal: Obj | undefined;
    const streaming = () =>
      req.getResponseHeader("content-type")?.startsWith("application/x-ndjson");
    const fail = (status: number, detail?: string) => {
      if (status === 401) window.dispatchEvent(new Event("bob:exit"));
      if (detail?.startsWith("PDF geschützt"))
        detail = t(
          detail,
          "Protected PDF · not imported. Preview available with your password.",
        );
      reject(
        new ApiError(
          status,
          (typeof detail === "string" && detail) ||
            t("Upload fehlgeschlagen", "Upload failed"),
        ),
      );
    };
    req.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0)
        report({ progress: Math.floor((e.loaded / e.total) * 100) });
    };
    function consume() {
      const text = req.responseText;
      while (offset < text.length) {
        const end = text.indexOf("\n", offset);
        if (end === -1) break;
        const line = text.slice(offset, end);
        offset = end + 1;
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (terminal) throw new Error();
        if (["inspect", "extract", "save"].includes(msg.phase))
          report({ phase: msg.phase, progress: 100 });
        else if (msg.phase === "ready" || msg.phase === "failed")
          terminal = msg;
        else throw new Error();
      }
    }
    req.onprogress = () => {
      if (!streaming()) return;
      try {
        consume();
      } catch {
        fail(502);
        req.abort();
      }
    };
    req.onload = () => {
      try {
        let result;
        if (streaming()) {
          consume();
          if (!terminal || req.responseText.slice(offset).trim())
            return fail(502);
          if (terminal.phase === "failed")
            return fail(terminal.status, terminal.detail);
          result = terminal.file;
        } else result = JSON.parse(req.responseText);
        if (req.status === 200 && result.id && result.rev > 0 && result.meta)
          resolve(result);
        else fail(req.status, result?.detail);
      } catch {
        fail(req.status);
      }
    };
    req.onerror = () => fail(0, t("Verbindung verloren", "Connection lost"));
    req.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    req.send(data);
  });
}

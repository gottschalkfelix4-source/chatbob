import { useState, useRef, useEffect, useCallback } from "react";
import { t, url } from "./api";
import { useHub } from "./state";
import { Issue, Modal } from "./ui";
import "./protectedPreview.css";

const endpoint = "files/protected-preview";
type View = { count: number; start: number; pages: string[] };

export function ProtectedPreview({
  file,
  error,
}: {
  file: File;
  error: string;
}) {
  const h = useHub();
  const [open, show] = useState(false);
  const close = useCallback(() => show(false), []);
  if (
    !/\.pdf$/i.test(file.name) ||
    !/^(?:PDF geschützt|Protected PDF)/.test(error) ||
    !h.can("upload") ||
    !h.can("office")
  )
    return null;
  if (file.size > 12 * 1024 ** 2)
    return (
      <small>{t("Kurzansicht bis 12 MiB.", "Preview up to 12 MiB.")}</small>
    );
  if (
    !window.isSecureContext ||
    !(
      location.protocol === "https:" ||
      ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    )
  )
    return (
      <small>
        {t(
          "Kurzansicht nur über HTTPS oder lokal.",
          "Preview requires HTTPS or localhost.",
        )}
      </small>
    );
  return (
    <>
      <button type="button" onClick={() => show(true)}>
        {t("Kurzansicht mit Passwort", "Preview with password")}
      </button>
      {open && (
        <Viewer key={h.user.id} owner={h.user.id} file={file} close={close} />
      )}
    </>
  );
}

function Viewer({
  owner,
  file,
  close,
}: {
  owner: string;
  file: File;
  close: () => void;
}) {
  const secret = useRef<HTMLInputElement>(null);
  const [first, setFirst] = useState("1");
  const [data, display] = useState<View>();
  const [page, go] = useState(0);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [expiry] = useState(() => Date.now() + 180000);
  const [left, setLeft] = useState(180);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    function hide() {
      if (document.hidden) close();
    }
    function tick() {
      const remaining = Math.ceil((expiry - Date.now()) / 1000);
      if (remaining <= 0) close();
      else setLeft(remaining);
    }
    const timer = window.setInterval(tick, 1000);
    const deadline = window.setTimeout(close, Math.max(0, expiry - Date.now()));
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    window.addEventListener("bob:exit", close);
    const field = secret.current;
    field?.focus();
    return () => {
      current.current?.abort();
      if (field) field.value = "";
      window.clearInterval(timer);
      window.clearTimeout(deadline);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", close);
      window.removeEventListener("bob:exit", close);
    };
  }, [close, expiry]);

  async function read() {
    if (
      busy ||
      current.current ||
      !secret.current ||
      Date.now() >= expiry ||
      document.hidden
    )
      return;
    const n = Number(first);
    if (!Number.isInteger(n) || n < 1 || n > 400)
      return warn(
        t(
          "Startseite zwischen 1 und 400 wählen.",
          "Choose a starting page from 1 to 400.",
        ),
      );
    const encoded = new TextEncoder().encode(secret.current.value);
    secret.current.value = "";
    if (encoded.length === 0 || encoded.length > 512) {
      encoded.fill(0);
      secret.current.focus();
      return warn(
        t("Vorhandenes Passwort eingeben.", "Enter the existing password."),
      );
    }
    // Bytes stay out of query keys, message state, URLs, form submission and diagnostics.
    const header = new DataView(new ArrayBuffer(4));
    header.setUint16(0, encoded.length);
    header.setUint16(2, n);
    const body = new Blob([header.buffer, encoded, file], {
      type: "application/octet-stream",
    });
    encoded.fill(0);
    const pending = new AbortController();
    current.current = pending;
    wait(true);
    warn("");
    try {
      const response = await fetch(url(endpoint), {
        method: "POST",
        body,
        credentials: "same-origin",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: pending.signal,
        headers: { "X-Chatbob": "1", "X-Chatbob-Owner": owner },
      });
      if (response.status === 401) {
        window.dispatchEvent(new Event("bob:exit"));
        return close();
      }
      if (response.status === 429)
        return warn(
          t(
            "Bitte kurz warten und erneut versuchen.",
            "Please wait before trying again.",
          ),
        );
      if (response.status === 413)
        return warn(
          t("Zu groß für die Kurzansicht.", "Too large for preview."),
        );
      if ([403, 409].includes(response.status))
        return warn(
          t(
            "Konto, Rechte und sichere Verbindung prüfen.",
            "Check your account, permissions and secure connection.",
          ),
        );
      if (response.status >= 500 || response.status === 408)
        return warn(
          t(
            "Kurzansicht derzeit nicht verfügbar.",
            "Preview is currently unavailable.",
          ),
        );
      if (!response.ok)
        return warn(
          t(
            "PDF, Startseite und vorhandenes Passwort prüfen.",
            "Check the PDF, starting page and existing password.",
          ),
        );
      const result: View = await response.json();
      if (!pending.signal.aborted && Date.now() < expiry && !document.hidden) {
        go(0);
        display(result);
      }
    } catch {
      if (!pending.signal.aborted)
        warn(t("Kurzansicht nicht verfügbar.", "Preview unavailable."));
    } finally {
      current.current = null;
      wait(false);
    }
  }

  return (
    <Modal title={t("Geschütztes PDF", "Protected PDF")} close={close}>
      <section
        className="shortPdf"
        onKeyDown={(e) => e.stopPropagation()}
        onPaste={(e) => e.stopPropagation()}
        onDrop={(e) => e.stopPropagation()}
      >
        <div className="row wrap">
          <strong className="ellipsis">{file.name}</strong>
          <small>
            {t("Schließt in ", "Closes in ")}
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
          </small>
        </div>
        {!data ? (
          <>
            <p>
              {t(
                "PDF und Passwort werden einmalig an deinen Chatbob-Server gesendet. Er liefert bis zu sechs Seiten als Bilder. Keine Ablage, keine KI. Die Ansicht schließt spätestens nach drei Minuten oder beim Tabwechsel.",
                "Your PDF and password are sent once to this Chatbob server for up to six page images. No library entry or AI request. The preview closes after three minutes or when switching tabs.",
              )}
            </p>
            <label>
              {t("Startseite", "Starting page")}
              <input
                type="number"
                min={1}
                max={400}
                value={first}
                disabled={busy}
                onChange={(e) => setFirst(e.target.value)}
              />
            </label>
            <label>
              {t("PDF-Passwort", "PDF password")}
              <input
                ref={secret}
                type="password"
                autoComplete="off"
                disabled={busy}
                spellCheck={false}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void read();
                  }
                }}
              />
            </label>
            {error && <Issue error={error} />}
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void read()}
            >
              {busy
                ? t("Öffne …", "Opening…")
                : t("Für diese Ansicht öffnen", "Open for preview")}
            </button>
          </>
        ) : (
          <>
            <div className="row wrap">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => go(page - 1)}
              >
                {t("Zurück", "Previous")}
              </button>
              <span role="status">
                {t("Seite ", "Page ")}
                {data.start + page} / {data.count}
              </span>
              <button
                type="button"
                disabled={page + 1 === data.pages.length}
                onClick={() => go(page + 1)}
              >
                {t("Weiter", "Next")}
              </button>
              {data.pages.length !== data.count && (
                <button
                  type="button"
                  onClick={() => {
                    setFirst(
                      String(
                        data.start + data.pages.length > data.count
                          ? 1
                          : data.start + data.pages.length,
                      ),
                    );
                    display(undefined);
                  }}
                >
                  {t("Anderer Bereich …", "Another range…")}
                </button>
              )}
            </div>
            <div className="shortPdfPages scroll" tabIndex={0} key={page}>
              <img
                draggable={false}
                src={"data:image/jpeg;base64," + data.pages[page]}
                alt={
                  t("Vorschau der Seite ", "Preview of page ") +
                  (data.start + page)
                }
              />
            </div>
          </>
        )}
        <button type="button" onClick={close}>
          {t("Ansicht schließen", "Close preview")}
        </button>
      </section>
    </Modal>
  );
}

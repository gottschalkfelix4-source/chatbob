import { useEffect, useRef, useState } from "react";
import { Download, FileOutput } from "lucide-react";
import { call, download, t, type Obj, type Ref } from "./api";
import { Action, Issue, Modal } from "./ui";
import "./pdfExtract.css";

type Mode = "pages" | "text" | "tables";

function parsePages(v: string, maximum: number) {
  const values = new Set<number>();
  for (const fragment of v.split(",")) {
    const m = /^\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*$/.exec(fragment);
    if (!m) return [];
    const start = Number(m[1]),
      end = Number(m[2] || m[1]);
    if (start < 1 || start > end || end > maximum || end - start > 29)
      return [];
    for (let n = start; n <= end; n++) values.add(n);
    if (values.size > 30) return [];
  }
  return [...values].sort((a, b) => a - b);
}

function TablePreview({ rows }: { rows: string[][] }) {
  return (
    <div className="extractTable scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {rows[0].map((cell, i) => (
              <th key={i} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(1).map((row, n) => (
            <tr key={n}>
              {row.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PdfExtract({
  file,
  pages,
  index,
  rect,
  canUse,
  query,
  close,
}: {
  file: Ref;
  pages: Obj[];
  index: number;
  rect?: number[];
  canUse: boolean;
  query: string;
  close: () => void;
}) {
  const hasArea = !!rect && !pages[index - 1]?.ocr && canUse;
  const [mode, setMode] = useState<Mode>(hasArea ? "text" : "pages");
  const [range, setRange] = useState(String(index));
  const [area, toggle] = useState(hasArea);
  const [result, show] = useState<Obj>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const working = useRef<AbortController | null>(null);
  useEffect(() => () => working.current?.abort(), []);
  const selected = parsePages(range, pages.length);
  const partial =
    hasArea &&
    area &&
    mode === "text" &&
    selected.length === 1 &&
    selected[0] === index;
  const payload = {
    mode,
    rev: file.rev,
    pages: selected,
    rect: partial ? rect : undefined,
  };
  const requestId = JSON.stringify(payload);
  const preview = result?.requestId === requestId ? result : undefined;
  const matches = query.trim()
    ? pages.filter((p) =>
        p.text.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : [];
  const labels = {
    pages: t("Seiten", "Pages"),
    text: t("Text", "Text"),
    tables: t("Tabellen", "Tables"),
  };
  function clear() {
    show(undefined);
    warn("");
  }
  function choose(v: string) {
    setRange(v);
    clear();
  }
  async function run(format = "preview") {
    const controller = new AbortController();
    working.current = controller;
    wait(true);
    warn("");
    try {
      const fileResult = await call(
        "files/" + file.id + "/pdf/extract",
        "POST",
        { ...payload, format, ifMatch: preview?.proof },
        controller.signal,
        format !== "preview",
      );
      if (controller.signal.aborted) return;
      if (format === "preview") show({ ...fileResult, requestId });
      else
        download(
          fileResult,
          file.name.replace(/\.pdf$/i, "") +
            " - " +
            labels[mode] +
            " v" +
            file.rev +
            "." +
            format,
        );
    } catch (e) {
      if (!controller.signal.aborted) {
        warn((e as Error).message);
        if ([403, 404, 409].includes((e as Obj).status)) show(undefined);
      }
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return (
    <Modal
      title={t("PDF-Auszug", "Extract from PDF")}
      close={close}
      size="medium"
    >
      <div className="extractBox">
        <div className="extractSource">
          <strong className="ellipsis">{file.name}</strong>
          <span>v{file.rev}</span>
        </div>
        <fieldset disabled={busy}>
          <legend>
            {t(
              "Was möchtest du übernehmen?",
              "What would you like to extract?",
            )}
          </legend>
          <div className="extractModes">
            {(Object.keys(labels) as Mode[]).map((key) => (
              <button
                type="button"
                className="quiet"
                key={key}
                disabled={!canUse && key !== "pages"}
                aria-pressed={mode === key}
                onClick={() => {
                  setMode(key);
                  clear();
                }}
              >
                {labels[key]}
              </button>
            ))}
          </div>
          <label>
            {t("Seiten auswählen", "Select pages")}
            <input
              value={range}
              maxLength={150}
              onChange={(e) => choose(e.target.value)}
              placeholder="1–3, 5"
              aria-invalid={!selected.length}
            />
          </label>
          <div className="extractShortcuts">
            <button
              type="button"
              className="quiet"
              onClick={() => choose(String(index))}
            >
              {t("Aktuelle Seite", "Current page")}
            </button>
            {pages.length > 1 && pages.length <= 30 && (
              <button
                type="button"
                className="quiet"
                onClick={() => choose("1-" + pages.length)}
              >
                {t("Alle Seiten", "All pages")}
              </button>
            )}
            {matches.length > 0 && matches.length <= 30 && (
              <button
                type="button"
                className="quiet"
                onClick={() => choose(matches.map((p) => p.page).join(", "))}
              >
                {t("Suchtreffer", "Search results")} ({matches.length})
              </button>
            )}
          </div>
          <small>
            {selected.length
              ? t("Gewählt", "Selected") + " · " + selected.join(", ")
              : t(
                  "1 bis 30 Seiten, z. B. 1–3, 5",
                  "Choose 1 to 30 pages, e.g. 1–3, 5",
                )}
          </small>
          {mode === "text" &&
            hasArea &&
            selected.length === 1 &&
            selected[0] === index && (
              <label className="extractArea">
                <input
                  type="checkbox"
                  checked={area}
                  onChange={(e) => {
                    toggle(e.target.checked);
                    clear();
                  }}
                />
                {t(
                  "Nur Text im markierten Bereich",
                  "Only text in marked area",
                )}
              </label>
            )}
          <p className="caption">
            {mode === "pages"
              ? t(
                  "Neue PDF mit den gewählten Seiten. Kommentare, Markierungen, Formularfelder, Links und separat erkannter OCR-Text werden nicht übernommen.",
                  "New PDF with the selected pages. Comments, highlights, form fields, links and separately recognized OCR text are omitted.",
                )
              : mode === "tables"
                ? t(
                    "Bitte Spalten und Werte prüfen. Die erste Zeile dient als Kopf. In Excel bleiben alle Werte als Text erhalten.",
                    "Check the columns and values. The first row is treated as a header. Excel keeps all values as text.",
                  )
                : t(
                    "Der Auszug verwendet vorhandenen Text. OCR wird hier nicht automatisch gestartet.",
                    "This extracts existing text. OCR does not start automatically.",
                  )}
          </p>
        </fieldset>
        {error && <Issue error={error} />}
        {preview?.fontWarning && (
          <p role="status" className="caption">
            {t(
              "Die PDF-Schrift kann einzelne Zeichen auslassen. Verwende für die vollständigen Zeichen TXT oder Excel.",
              "Some characters may be missing from the PDF font. Use TXT or Excel to preserve them.",
            )}
          </p>
        )}
        {preview && (
          <div className="extractResult" data-mode={mode}>
            {preview.pages.map((item: Obj) => (
              <section key={item.page}>
                <strong>
                  {t("Seite ", "Page ")}
                  {item.page}
                  {mode !== "pages" &&
                    item.ocr &&
                    t(" · OCR prüfen", " · Review OCR")}
                  {mode !== "pages" &&
                    item.scan &&
                    t(" · Scan noch nicht erkannt", " · Scan not yet read")}
                </strong>
                {mode === "pages" && item.thumbnail && (
                  <img
                    src={"data:image/png;base64," + item.thumbnail}
                    alt={
                      t("Vorschau der Seite ", "Preview of page ") + item.page
                    }
                  />
                )}
                {mode === "text" && (
                  <pre>
                    {item.text ||
                      t(
                        "Kein Text in der Auswahl.",
                        "No text in this selection.",
                      )}
                  </pre>
                )}
                {mode === "tables" &&
                  (!item.tables.length ? (
                    <p>
                      {t(
                        "Keine wiederkehrenden Spalten erkannt.",
                        "No consistent columns detected.",
                      )}
                    </p>
                  ) : (
                    item.tables.map((rows: string[][], i: number) => (
                      <TablePreview key={i} rows={rows} />
                    ))
                  ))}
              </section>
            ))}
          </div>
        )}
        <div className="extractActions">
          {!preview ? (
            <Action
              className="primary"
              disabled={!selected.length || busy}
              onRun={() => run()}
            >
              <FileOutput />
              {t("Auszug prüfen", "Preview selection")}
            </Action>
          ) : (
            <>
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={clear}
              >
                {t("Zurück", "Back")}
              </button>
              {mode !== "pages" && (
                <Action
                  disabled={!preview.count || busy}
                  onRun={() => run(mode === "text" ? "txt" : "xlsx")}
                >
                  <Download />
                  {mode === "text" ? "TXT" : "Excel"}
                </Action>
              )}
              <Action
                className="primary"
                disabled={!preview.count || busy}
                onRun={() => run("pdf")}
              >
                <Download />
                {t("PDF speichern", "Save PDF")}
              </Action>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

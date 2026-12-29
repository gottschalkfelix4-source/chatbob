import { useEffect, useState } from "react";
import { ArrowUpRight, Download, FileLock2 } from "lucide-react";
import {
  call,
  type Msg,
  type Obj,
  type Ref,
  region,
  run,
  save,
  t,
  url,
} from "./api";
import { KindIcon } from "./ui";
import { useHub } from "./state";
import { AnswerActivity } from "./AnswerActivity";
import { FileThumbnail } from "./FileTag";
import { deniedStatus, signalFileAccess, useDeniedFiles } from "./FileAccess";
import "./generatedFile.css";

const formats = ["docx", "xlsx", "pptx", "pdf"];
type OutputFile = Ref & { ext: string; actions: string[]; currentRev?: number };
type OutputMessage = Pick<Msg, "role" | "state" | "meta">;
function checkedFile(f: Obj): OutputFile | undefined {
  if (
    !f ||
    f.blocked ||
    f.kind !== "file" ||
    !Array.isArray(f.actions) ||
    !f.actions.includes("view") ||
    typeof f.id !== "string" ||
    !/^[a-z0-9_-]{1,80}$/iu.test(f.id) ||
    !Number.isSafeInteger(f.rev) ||
    f.rev < 1 ||
    typeof f.name !== "string"
  )
    return;
  const ext = f.name.split(".").at(-1)?.toLowerCase();
  if (!ext || !formats.includes(ext)) return;
  return {
    id: f.id,
    rev: f.rev,
    name: f.name,
    ext,
    actions: f.actions,
    ...(Number.isSafeInteger(f.currentRev) && f.currentRev >= f.rev
      ? { currentRev: f.currentRev }
      : {}),
  };
}

// An explicit list is authoritative, even if a stale legacy reference
// remains in the same message. A blocked item keeps its place in the list.
function outputSlots(m: OutputMessage): (OutputFile | undefined)[] {
  if (m.role !== "assistant" || m.state !== "done") return [];
  const { outputs, generated } = m.meta;
  if (outputs === undefined) return [checkedFile(generated)];
  return Array.isArray(outputs) ? outputs.map(checkedFile) : [];
}

export function outputFiles(m: OutputMessage): OutputFile[] {
  return outputSlots(m).filter((file): file is OutputFile => !!file);
}

export function outputFile(m: OutputMessage) {
  return outputFiles(m)[0];
}

function unavailable() {
  return (
    <small className="generatedUnavailable">
      <FileLock2 aria-hidden="true" />
      {t("Datei nicht verfügbar", "File unavailable")}
    </small>
  );
}

function draftText(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 240) : "";
}

// Drafts contain only a bounded server-provided sample. No permanent
// document exists yet, so show literal text and never issue a file request.
export function DraftPreview({ m }: { m: OutputMessage }) {
  const {
    generate,
    formats: requested,
    currentExt,
    draftPreview: preview,
    phase,
  } = m.meta;
  if (
    m.role !== "assistant" ||
    !["waiting", "running"].includes(m.state) ||
    !formats.includes(generate)
  )
    return null;
  const targets = [
    ...new Set<string>(
      [generate, ...(Array.isArray(requested) ? requested : [])].filter((x) =>
        formats.includes(x),
      ),
    ),
  ];
  const ext = targets.includes(currentExt) ? currentExt : generate;
  const title = draftText(preview?.title);
  const rows: string[][] = Array.isArray(preview?.rows)
    ? preview.rows
        .slice(0, 32)
        .filter(Array.isArray)
        .map((row: unknown[]) => row.slice(0, 4).map(draftText))
        .filter((row: string[]) => row.some(Boolean))
    : [];
  const lines: string[] = Array.isArray(preview?.lines)
    ? preview.lines
        .slice(0, 32)
        .map(draftText)
        .filter((line: string) => line && line !== title)
    : [];
  const table = rows.length > 0 && (ext === "xlsx" || lines.length === 0);
  const visibleRows = table ? [rows[0], ...rows.slice(1).slice(-4)] : [];
  const columns = Math.max(1, ...visibleRows.map((row) => row.length));
  const content = table || lines.length > 0;
  const visibleLines = lines.slice(ext === "pptx" ? -3 : -4);
  const editing = !["build", "save", "preview"].includes(phase);
  const label = t("Entwurf", "Draft");
  return (
    <section
      className="generatedFile generatedDraft"
      data-format={ext}
      data-writing={editing}
      data-content={content}
      aria-label={t("Live-Vorschau", "Live preview")}
      aria-busy="true"
    >
      <div className="generatedPage">
        <div className="draftPage" key={ext} dir="auto" aria-live="off">
          {title && <strong className="draftTitle">{title}</strong>}
          {table ? (
            <table>
              <tbody>
                {visibleRows.map((row, i) => (
                  <tr key={i ? rows.length - visibleRows.length + i : 0}>
                    {Array.from({ length: columns }, (_, j) =>
                      i === 0 ? (
                        <th scope="col" key={j}>
                          {row[j]}
                        </th>
                      ) : (
                        <td key={j}>{row[j]}</td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            visibleLines.map((line, i) => (
              <p key={lines.length - visibleLines.length + i}>{line}</p>
            ))
          )}
          {!content && (
            <div className="draftPending" aria-hidden="true">
              {!title && <i />}
              <i />
              <i />
              <i />
            </div>
          )}
        </div>
      </div>
      <div className="generatedFooter">
        <div className="generatedTitle">
          <KindIcon ext={ext} />
          <div>
            <strong>{label}</strong>
            {targets.length === 1 ? (
              <small>{ext.toUpperCase()}</small>
            ) : (
              <div className="draftFormats">
                {targets.map((target) => (
                  <span
                    key={target}
                    aria-current={target === ext ? "step" : undefined}
                  >
                    {target.toUpperCase()}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// The conversion bridge is optional. Only read an authorized view of the
// exact revision when the page image failed. Never fall back to model output.
export function FileExcerpt({ view }: { view: Obj }) {
  const sheet = view.sheets?.[0];
  if (sheet?.cells) {
    const cols = "ABCD".slice(0, Math.max(1, sheet.cols)).split("");
    return (
      <div className="generatedExcerpt">
        <strong>{sheet.name}</strong>
        <table>
          <tbody>
            {Array.from({ length: Math.min(6, sheet.rows) }, (_, i) => (
              <tr key={i}>
                {cols.map((col) => {
                  const cell = sheet.cells[col + (i + 1)];
                  return (
                    <td key={col}>
                      {String(
                        cell?.value ?? (cell?.state === "unknown" ? "#?" : ""),
                      ).slice(0, 90)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const lines: string[] = (
    view.slides?.[0]?.shapes ||
    view.blocks ||
    view.pages ||
    []
  )
    .map((x: Obj) => x?.text)
    .filter((x: unknown) => typeof x === "string" && x.trim())
    .slice(0, 6);
  return lines.length ? (
    <div className="generatedExcerpt">
      {lines.map((s, i) => (
        <p key={i}>{s.slice(0, 500)}</p>
      ))}
    </div>
  ) : (
    <span>
      {t("Für Details die Datei öffnen", "Open the file for details")}
    </span>
  );
}

function Card({ file }: { file: OutputFile }) {
  const h = useHub();
  const beside = h.doc?.id === file.id && h.doc.rev === file.rev;
  const base = "files/" + file.id;
  const [mode, setMode] = useState<"image" | "ready" | "fallback" | "failed">(
    "image",
  );
  const [result, setResult] = useState<Obj>();
  useEffect(() => {
    if (beside || mode !== "fallback") return;
    const c = new AbortController();
    void call<Obj>(base + "/view?rev=" + file.rev, "GET", undefined, c.signal)
      .then((data) => {
        if (c.signal.aborted) return;
        if (
          data?.actor !== h.user.id ||
          data?.file?.id !== file.id ||
          data.rev !== file.rev ||
          !data.file.actions?.includes("view") ||
          !data.view
        )
          signalFileAccess(h.user.id, file, false);
        else setResult(data);
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        if (deniedStatus(e)) signalFileAccess(h.user.id, file, false);
        else setMode("failed");
      });
    return () => c.abort();
  }, [base, file.rev, file.id, h.user.id, mode, beside]);
  const canDownload =
    h.can("export") &&
    file.actions.includes("download") &&
    (!result || result.file.actions.includes("download"));
  const open = () =>
    h.show({ id: file.id, rev: file.rev, name: file.name, ext: file.ext });
  const download = canDownload && (
    <button
      type="button"
      aria-label={t("Herunterladen", "Download")}
      title={
        t("Herunterladen", "Download") + " · " + file.name + " · v" + file.rev
      }
      onClick={() =>
        run(() => save(base + "/download?rev=" + file.rev, file.name))
      }
    >
      <Download aria-hidden="true" />
    </button>
  );
  const revision = file.ext.toUpperCase() + " · v" + file.rev;
  const earlier = !!file.currentRev && file.currentRev > file.rev;
  return (
    <section
      className={"generatedFile" + (beside ? " beside" : "")}
      data-format={file.ext}
      data-file-ref={file.id}
      data-version={file.rev}
      aria-label={file.name}
    >
      {beside ? (
        <>
          <button
            type="button"
            className="fileLink"
            onClick={() => {
              h.setDocView(true);
              requestAnimationFrame(() =>
                document
                  .getElementById("file-panel-" + file.id)
                  ?.focus({ preventScroll: true }),
              );
            }}
          >
            <FileThumbnail file={file} enabled />
            <span className="fileLinkText">
              <span className="ellipsis">{file.name}</span>
              <small>
                {revision} ·{" "}
                {earlier
                  ? t("Frühere Version", "Earlier version")
                  : t("Geöffnet", "Open")}
              </small>
            </span>
            <ArrowUpRight aria-hidden="true" />
          </button>
          {download && <div className="generatedActions">{download}</div>}
        </>
      ) : (
        <>
          <button
            className="generatedPage"
            type="button"
            onClick={open}
            aria-label={
              t("Vorschau öffnen", "Open preview") + " · " + file.name
            }
          >
            {(mode === "image" || mode === "ready") && (
              <img
                loading="lazy"
                decoding="async"
                alt={t("Erste Seite", "First page")}
                src={url(
                  base + "/preview?rev=" + file.rev + "&scale=1.3&compact=true",
                )}
                onLoad={() => setMode("ready")}
                onError={() => setMode("fallback")}
              />
            )}
            {mode === "failed" ? (
              <span className="noThumbnail">
                {t(
                  "Vorschau nicht verfügbar · Datei öffnen",
                  "Preview unavailable · Open file",
                )}
              </span>
            ) : result ? (
              <FileExcerpt view={result.view} />
            ) : (
              mode !== "ready" && <AnswerActivity phase="preview" />
            )}
          </button>
          <div className="generatedFooter">
            <div className="generatedTitle">
              <KindIcon ext={file.ext} />
              <div>
                <strong title={file.name}>{file.name}</strong>
                <small>
                  {revision}
                  {earlier && " · " + t("Frühere Version", "Earlier version")}
                </small>
              </div>
            </div>
            <div className="generatedActions">
              <button type="button" className="generatedOpen" onClick={open}>
                {t("Öffnen", "Open")}
                <ArrowUpRight aria-hidden="true" />
              </button>
              {download}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default function GeneratedFile({ m }: { m: Msg }) {
  const h = useHub();
  const denied = useDeniedFiles(h.user.id);
  const slots = outputSlots(m).map((f) => (f && !denied(f) ? f : undefined));
  const missing = m.meta.chartRequested
    ? slots.flatMap((f, i) => {
        const ref = m.meta.outputs?.[i] ?? m.meta.generated;
        return f && ref?.outline?.charts === 0 ? [f.ext.toUpperCase()] : [];
      })
    : [];
  const notice = missing.length ? (
    <p>
      {missing.join(", ")} ·{" "}
      {t(
        "Kein passendes Diagramm. Verwende eine kurze Tabelle mit eindeutigen Namen und einer vollständigen Zahlenspalte in derselben Einheit.",
        "No suitable chart. Use a short table with unique names and a complete numeric column in a single unit.",
      )}
    </p>
  ) : null;
  const cards = slots.map((f, i) =>
    f ? (
      <Card key={h.user.id + ":" + f.id + ":" + f.rev + ":" + i} file={f} />
    ) : (
      <div className="generatedBlocked" key={"blocked-" + i}>
        {unavailable()}
      </div>
    ),
  );
  if (slots.length > 1) {
    const n = slots.filter(Boolean).length;
    return (
      <>
        {n > 0 && (
          <div className="generatedSummary">
            {n === 1
              ? t("Eine Datei ist fertig.", "One file is ready.")
              : t(`${n} Dateien sind fertig.`, `${n} files are ready.`)}
            {notice}
          </div>
        )}
        <div className="generatedFiles">{cards}</div>
      </>
    );
  }
  const file = slots[0];
  if (!file) return unavailable();
  const detail = (m.meta.outputs?.[0] ?? m.meta.generated).outline || {};
  const total =
    typeof detail.total === "number" && Number.isFinite(detail.total)
      ? detail.total.toLocaleString(region, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }) +
        (typeof detail.unit === "string" && detail.unit
          ? " " + detail.unit
          : "")
      : "";
  const title = file.name.replace(/\.[^.]+$/, "");
  const labels = Array.isArray(detail.headers)
    ? detail.headers.filter((s: unknown) => typeof s === "string")
    : [];
  return (
    <>
      <div className="generatedSummary">
        <strong>{title}</strong>
        {t(" ist fertig.", " is ready.")}
        {total ? (
          <span
            title={
              typeof detail.address === "string" ? detail.address : undefined
            }
          >
            {t(
              ` ${detail.rows} ${detail.rows === 1 ? "Posten ergibt" : "Posten ergeben"} zusammen `,
              ` ${detail.rows} ${detail.rows === 1 ? "item totals" : "items total"} `,
            )}
            <strong>{total}</strong>.
          </span>
        ) : detail.slides ? (
          t(
            ` Die Präsentation hat ${detail.slides} ${detail.slides === 1 ? "Folie" : "Folien"}.`,
            ` The presentation has ${detail.slides} ${detail.slides === 1 ? "slide" : "slides"}.`,
          )
        ) : detail.pages > 1 ? (
          t(
            ` Das PDF hat ${detail.pages} Seiten.`,
            ` The PDF has ${detail.pages} pages.`,
          )
        ) : detail.rows > 0 && labels.length > 0 && detail.sheets === 1 ? (
          t(
            ` Die Tabelle hat ${detail.rows} ${detail.rows === 1 ? "Datenzeile" : "Datenzeilen"}.`,
            ` The table has ${detail.rows} ${detail.rows === 1 ? "data row" : "data rows"}.`,
          )
        ) : (
          ""
        )}
        {labels.length > 0 && (
          <p>
            {t("Spalten", "Columns")} · {labels.join(", ")}
            {detail.columns > labels.length ? " …" : ""}
          </p>
        )}
        {notice}
      </div>
      {cards}
    </>
  );
}

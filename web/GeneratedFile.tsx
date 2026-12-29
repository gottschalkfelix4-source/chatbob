import { useEffect, useState } from "react";
import { ArrowUpRight, Download, FileLock2 } from "lucide-react";
import { call, type Msg, type Obj, type Ref, run, save, t, url } from "./api";
import { KindIcon } from "./ui";
import { useHub } from "./state";
import { AnswerActivity } from "./AnswerActivity";
import "./generatedFile.css";

type OutputFile = Ref & { ext: string; actions: string[] };

export function outputFile(
  m: Pick<Msg, "role" | "state" | "meta">,
): OutputFile | undefined {
  const f = m.meta.generated;
  if (
    m.role !== "assistant" ||
    m.state !== "done" ||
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
  if (!["docx", "xlsx", "pptx", "pdf"].includes(ext)) return;
  return { id: f.id, rev: f.rev, name: f.name, ext, actions: f.actions };
}

function unavailable() {
  return (
    <small className="generatedUnavailable">
      <FileLock2 aria-hidden="true" />
      {t("Datei nicht verfügbar", "File unavailable")}
    </small>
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
  const [mode, setMode] = useState<
    "image" | "ready" | "fallback" | "unavailable"
  >("image");
  const [result, setResult] = useState<Obj>();
  useEffect(() => {
    if (beside || mode !== "fallback") return;
    const c = new AbortController();
    void call<Obj>(base + "/view?rev=" + file.rev, "GET", undefined, c.signal)
      .then((data) => {
        if (c.signal.aborted) return;
        if (
          data?.file?.id !== file.id ||
          data.rev !== file.rev ||
          !data.file.actions?.includes("view") ||
          !data.view
        )
          setMode("unavailable");
        else setResult(data);
      })
      .catch(() => {
        if (!c.signal.aborted) setMode("unavailable");
      });
    return () => c.abort();
  }, [base, file.rev, file.id, mode, beside]);
  if (!beside && mode === "unavailable") return unavailable();
  const canDownload =
    h.can("export") &&
    file.actions.includes("download") &&
    (!result || result.file.actions.includes("download"));
  const open = () =>
    h.show({ id: file.id, rev: file.rev, name: file.name, ext: file.ext });
  return (
    <section
      className={"generatedFile" + (beside ? " beside" : "")}
      data-format={file.ext}
      aria-label={file.name}
    >
      {beside ? (
        <button
          type="button"
          className="fileLink"
          onClick={() => h.setDocView(true)}
        >
          <KindIcon ext={file.ext} />
          <span className="ellipsis">{file.name}</span>
          <ArrowUpRight aria-hidden="true" />
        </button>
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
            {mode !== "fallback" && (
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
            {result ? (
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
                  {file.ext.toUpperCase()} · v{file.rev}
                </small>
              </div>
            </div>
            <div className="generatedActions">
              <button type="button" className="generatedOpen" onClick={open}>
                {t("Öffnen", "Open")}
                <ArrowUpRight aria-hidden="true" />
              </button>
              {canDownload && (
                <button
                  type="button"
                  aria-label={t("Herunterladen", "Download")}
                  title={t("Herunterladen", "Download")}
                  onClick={() =>
                    run(() =>
                      save(base + "/download?rev=" + file.rev, file.name),
                    )
                  }
                >
                  <Download aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default function GeneratedFile({ m }: { m: Msg }) {
  const h = useHub();
  const file = outputFile(m);
  if (!file) return unavailable();
  const detail = m.meta.generated.outline || {};
  const title = file.name.replace(/\.[^.]+$/, "");
  const labels = Array.isArray(detail.headers)
    ? detail.headers.filter((s: unknown) => typeof s === "string")
    : [];
  return (
    <>
      <div className="generatedSummary">
        <strong>{title}</strong>
        {t(" ist fertig.", " is ready.")}
        {detail.slides
          ? t(
              ` Die Präsentation hat ${detail.slides} ${detail.slides === 1 ? "Folie" : "Folien"}.`,
              ` The presentation has ${detail.slides} ${detail.slides === 1 ? "slide" : "slides"}.`,
            )
          : detail.pages > 1
            ? t(
                ` Das PDF hat ${detail.pages} Seiten.`,
                ` The PDF has ${detail.pages} pages.`,
              )
            : detail.rows > 0 && labels.length > 0 && detail.sheets === 1
              ? t(
                  ` Die Tabelle hat ${detail.rows} ${detail.rows === 1 ? "Datenzeile" : "Datenzeilen"}.`,
                  ` The table has ${detail.rows} ${detail.rows === 1 ? "data row" : "data rows"}.`,
                )
              : ""}
        {labels.length > 0 && (
          <p>
            {t("Spalten", "Columns")} · {labels.join(", ")}
            {detail.columns > labels.length ? " …" : ""}
          </p>
        )}
      </div>
      <Card key={h.user.id + ":" + file.id + ":" + file.rev} file={file} />
    </>
  );
}

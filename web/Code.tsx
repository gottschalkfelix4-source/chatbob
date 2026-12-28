import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { Play, Square, Download, FileText, Code2 } from "lucide-react";
import { type Obj, type List, t, saveText, useData, call } from "./api";
import { Modal, CheckBox, Field, Issue, Action } from "./ui";
import { useHub } from "./state";
import { Rich } from "./Answer";

export function StaticHtml({ source }: { source: string }) {
  const body = useMemo(
    () =>
      DOMPurify.sanitize(source, {
        ALLOWED_TAGS:
          "main header footer article section aside div span p pre strong b blockquote hr u s i em small h1 h2 h3 h4 h5 h6 code ul li ol dl dd dt details summary table thead th tbody td tr tfoot caption label progress meter br sub sup mark button select option textarea input output".split(
            " ",
          ),
        ALLOWED_ATTR:
          "class title lang dir colspan rowspan value label max min step placeholder checked selected disabled type open".split(
            " ",
          ),
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
        FORBID_ATTR: [
          "src",
          "srcset",
          "href",
          "style",
          "formaction",
          "action",
          "name",
          "id",
          "target",
          "autofocus",
        ],
      }).replace(
        /<input\b[^>]*type="(?!(checkbox|radio|range|number|text|color|date)")\w+"[^>]*>/gi,
        "",
      ),
    [source],
  );
  const html =
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src ' +
    "'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'" +
    '"><style>body{font:16px/1.5 system-ui;color:#292724;padding:18px;margin:0;overflow-wrap:anywhere}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:5px 12px}summary{cursor:pointer}input{max-width:100%}pre{white-space:pre-wrap}button{padding:7px 12px}</style>' +
    body;
  return (
    <div className="stack tight">
      <small>
        {t(
          "Isolierte HTML-Vorschau ohne Skripte und externe Inhalte.",
          "Isolated HTML preview without scripts or remote content.",
        )}
      </small>
      <iframe
        title={t("HTML-Vorschau", "HTML preview")}
        sandbox=""
        srcDoc={html}
        referrerPolicy="no-referrer"
        style={{
          width: "100%",
          height: "46dvh",
          background: "white",
          border: "1px solid var(--line)",
          borderRadius: 8,
        }}
      />
    </div>
  );
}

export default function CodeWorkspace({ d }: { d: Obj }) {
  const h = useHub();
  const key =
    (
      {
        javascript: "js",
        python: "py",
        typescript: "ts",
        shell: "sh",
        markdown: "md",
        html: "html",
        js: "js",
        py: "py",
        md: "md",
        ts: "ts",
        json: "json",
        css: "css",
        sql: "sql",
        sh: "sh",
      } as Obj
    )[d.lang] || "txt";
  const [source, set] = useState<string>(d.src || ""),
    [lang, language] = useState<string>(key);
  const [files, attach] = useState<string[]>([]),
    [checked, check] = useState(false),
    [out, result] = useState<Obj>(),
    [preview, display] = useState("editor");
  const [error, warn] = useState(""),
    [running, busy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const can = h.can("code") && ["py", "js"].includes(lang);
  const status = useData<Obj>(can ? "code/status" : "");
  const enabled = can && !!status.data?.available && !!status.data?.enabled;
  const list = useData<List>(enabled ? "items?kind=file&limit=500" : "");
  const selectable =
    list.data?.items.filter(
      (f) =>
        f.project === (h.project?.id || null) &&
        f.actions.includes("use") &&
        /^(txt|csv|tsv|json|jsonl|md|log|yaml|xml|html|py|js|sql)$/.test(
          f.meta.ext,
        ) &&
        f.meta.size <= 262144,
    ) || [];
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  function reset() {
    check(false);
    result(undefined);
    warn("");
  }
  async function execute() {
    if (!enabled || running || !checked) return;
    const ac = new AbortController();
    busy(true);
    controller.current = ac;
    warn("");
    result(undefined);
    try {
      const refs = selectable
        .filter((v) => files.includes(v.id))
        .map((f) => ({ id: f.id, rev: f.rev }));
      const response = await call<Obj>(
        "code/run",
        "POST",
        {
          code: source,
          lang,
          reviewed: true,
          project: h.project?.id,
          files: refs,
        },
        ac.signal,
      );
      result(response);
    } catch (e) {
      if (!ac.signal.aborted) warn((e as Error).message);
      else warn(t("Lauf abgebrochen.", "Run cancelled."));
    } finally {
      busy(false);
      check(false);
      controller.current = null;
    }
  }
  const labels: Obj = {
    done: t("Abgeschlossen", "Completed"),
    failed: t("Fehler im Programm", "Program error"),
    cancelled: t("Abgebrochen", "Cancelled"),
    limit: t(
      "Zeit- oder Rechenlimit erreicht",
      "Time or computation limit reached",
    ),
    output: t("Ausgabe gekürzt", "Output truncated"),
  };
  const edit = (
    <textarea
      readOnly={running}
      spellCheck={false}
      rows={13}
      className="mono"
      aria-label="Code"
      value={source}
      onChange={(e) => {
        set(e.target.value);
        reset();
      }}
    />
  );
  return (
    <Modal title={t("Arbeitsbereich", "Workspace")} close={h.close} size="wide">
      <div className="stack">
        <div className="formbar">
          <Field label={t("Sprache", "Language")}>
            <select
              disabled={running}
              value={lang}
              onChange={(e) => {
                language(e.target.value);
                reset();
                display("editor");
              }}
            >
              {Array.from(new Set([key, "py", "js", "html", "md", "txt"])).map(
                (l) => (
                  <option key={l} value={l}>
                    {{
                      py: "Python",
                      js: "JavaScript",
                      html: "HTML",
                      md: "Markdown",
                      txt: "Text",
                    }[l as "py"] || l.toUpperCase()}
                  </option>
                ),
              )}
            </select>
          </Field>
          {["html", "md"].includes(lang) && (
            <button
              aria-pressed={preview === "preview"}
              onClick={() =>
                display(preview === "preview" ? "editor" : "preview")
              }
            >
              <Code2 />
              {t("Vorschau", "Preview")}
            </button>
          )}
          <button onClick={() => saveText(source, "Chatbob." + lang)}>
            <Download />
            {t("Herunterladen", "Download")}
          </button>
          {h.can("office") && (
            <button
              disabled={running}
              onClick={() =>
                h.open("newFile", { src: source, lang, name: "Chatbob" })
              }
            >
              <FileText />
              {t("Als Datei öffnen", "Open as file")}
            </button>
          )}
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              preview === "preview" && !h.mobile
                ? "minmax(0,1fr) minmax(0,1fr)"
                : "minmax(0,1fr)",
            gap: 14,
          }}
        >
          {edit}
          {preview === "preview" &&
            (lang === "html" ? (
              <StaticHtml source={source} />
            ) : (
              <div className="scroll pad" style={{ maxHeight: "46dvh" }}>
                <Rich text={source} />
              </div>
            ))}
        </div>
        {can && !enabled && (
          <div className="caption">
            {status.data && !status.data.enabled
              ? t(
                  "Ausführung ist in den Richtlinien ausgeschaltet.",
                  "Execution is disabled by policy.",
                )
              : t(
                  "Der isolierte Code-Dienst ist nicht verbunden.",
                  "Isolated runner unavailable.",
                )}
          </div>
        )}
        {enabled && (
          <>
            <small>
              WASI · 96 MiB · 3 s · 64 KiB{" "}
              {t("Ausgabe · kein Netzwerk", "output · no network")}
            </small>
            <details className="expand">
              <summary>
                {t("Textdateien zuordnen", "Select text files")} ({files.length}
                /5)
              </summary>
              <p className="caption">
                {t(
                  "Im Programm verfügbar unter",
                  "Access from the program with",
                )}{" "}
                <code>files["Daten.csv"]</code>
              </p>
              {selectable.map((f) => (
                <CheckBox
                  key={f.id}
                  label={f.name + " · v" + f.rev}
                  value={files.includes(f.id)}
                  onChange={(v) => {
                    if (running || (v && files.length >= 5)) return;
                    reset();
                    attach(
                      v ? [...files, f.id] : files.filter((id) => id !== f.id),
                    );
                  }}
                />
              ))}
            </details>
            <div className="formbar">
              <CheckBox
                label={t(
                  "Code und Dateiauswahl für diesen Lauf geprüft",
                  "I reviewed this code and file selection",
                )}
                value={checked}
                onChange={(v) => check(v)}
              />
              {running ? (
                <button onClick={() => controller.current?.abort()}>
                  <Square />
                  {t("Abbrechen", "Stop")}
                </button>
              ) : (
                <Action
                  className="primary"
                  disabled={!checked || !source.trim()}
                  onRun={execute}
                >
                  <Play />
                  {t("Isoliert ausführen", "Run in isolation")}
                </Action>
              )}
            </div>
          </>
        )}
        {error && <Issue error={error} />}
        {out && (
          <div className="stack tight">
            <strong role="status">
              {labels[out.state] || out.state} · {out.ms} ms
            </strong>
            <pre
              className="route scroll"
              style={{ maxHeight: 280, whiteSpace: "pre-wrap" }}
            >
              {out.stdout}
              {out.stderr}
            </pre>
            {out.stdout && (
              <button onClick={() => saveText(out.stdout, "result.txt")}>
                <Download />
                {t("Ausgabe speichern", "Save output")}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

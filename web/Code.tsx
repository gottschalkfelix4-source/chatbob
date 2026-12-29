import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { Play, Square, Download, FileText, Code2 } from "lucide-react";
import { type Obj, type List, t, saveText, useData, call } from "./api";
import { Modal, CheckBox, Field, Issue, Action } from "./ui";
import { useHub } from "./state";
import { Rich } from "./Answer";
import { Calculator, demo } from "./CodeCalculator";

type Selection = { id: string; rev: number; name: string };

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
  const scope = JSON.stringify([h.user.id, h.project?.id, h.local, h.temp]);
  const firstScope = useRef(scope);
  useEffect(() => {
    if (scope !== firstScope.current) h.close();
  }, [scope]);
  const initial = (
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
  )[d.lang];
  const key = typeof initial === "string" ? initial : "txt";
  const [source, set] = useState<string>(d.src || ""),
    [lang, language] = useState<string>(key);
  const [files, attach] = useState<Selection[]>([]),
    [checked, check] = useState(false),
    [approval, approve] = useState<{
      token: string;
      binding: string;
      bytes: number;
    }>(),
    [out, result] = useState<Obj>(),
    [preview, display] = useState("editor");
  const [error, warn] = useState(""),
    [running, busy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const can = h.can("code") && ["py", "js"].includes(lang);
  const status = useData<Obj>(can ? "code/status" : "");
  const enabled = can && !!status.data?.available && !!status.data?.enabled;
  const list = useData<List>(
    enabled && h.can("export") ? "items?kind=file&limit=500" : "",
  );
  const selectable =
    list.data?.items.filter(
      (f) =>
        h.can("export") &&
        !f.expires &&
        (f.project ?? null) === (h.project?.id ?? null) &&
        f.actions.includes("use") &&
        f.actions.includes("download") &&
        status.data?.extensions?.includes(f.meta.ext) &&
        f.meta.size <= 262144,
    ) || [];
  const stale = files.some(
    (f) =>
      !selectable.some(
        (v) => v.id === f.id && v.rev === f.rev && v.name === f.name,
      ),
  );
  const origin: Selection | undefined = d.origin && {
    id: d.origin.id,
    name: d.origin.name,
    rev: d.origin.rev,
  };
  const body = { code: source, lang, project: h.project?.id, files, origin };
  const binding = JSON.stringify([h.user.id, body]);
  const ready = checked && !stale && approval?.binding === binding;
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [h.user.id, h.project?.id, enabled, stale],
  );
  useEffect(() => {
    check(false);
    approve(undefined);
    result(undefined);
  }, [h.user.id, h.project?.id, enabled, stale]);
  useEffect(() => {
    if (!approval || running) return;
    const timer = setTimeout(() => {
      check(false);
      approve(undefined);
      warn(
        t(
          "Prüfung abgelaufen. Bitte erneut prüfen.",
          "Review expired. Please review again.",
        ),
      );
    }, 300000);
    return () => clearTimeout(timer);
  }, [approval, running]);
  function reset() {
    controller.current?.abort();
    check(false);
    approve(undefined);
    result(undefined);
    warn("");
  }
  async function review(value: boolean) {
    if (running) return;
    reset();
    if (!value || !enabled || stale || !source.trim()) return;
    check(true);
    const ac = new AbortController();
    controller.current = ac;
    try {
      const response = await call<Obj>("code/plan", "POST", body, ac.signal);
      if (!ac.signal.aborted)
        approve({ token: response.approval, binding, bytes: response.bytes });
    } catch (e) {
      if (!ac.signal.aborted) {
        check(false);
        warn((e as Error).message);
        if (files.length) void list.refetch();
      }
    } finally {
      if (controller.current === ac) controller.current = null;
    }
  }
  async function execute() {
    if (!enabled || running || !ready || !approval) return;
    const ac = new AbortController();
    busy(true);
    controller.current = ac;
    warn("");
    result(undefined);
    try {
      const response = await call<Obj>(
        "code/run",
        "POST",
        {
          ...body,
          reviewed: true,
          approval: approval.token,
        },
        ac.signal,
      );
      if (!ac.signal.aborted) result(response);
    } catch (e) {
      if (!ac.signal.aborted) {
        warn((e as Error).message);
        if (files.length) void list.refetch();
      } else warn(t("Lauf abgebrochen.", "Run cancelled."));
    } finally {
      busy(false);
      check(false);
      approve(undefined);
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
  if (scope !== firstScope.current) return null;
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
              {Array.from(
                new Set([key, "py", "js", "html", "md", "json", "txt"]),
              ).map((l) => (
                <option key={l} value={l}>
                  {{
                    py: "Python",
                    js: "JavaScript",
                    html: "HTML",
                    md: "Markdown",
                    json: "JSON",
                    txt: "Text",
                  }[l as "py"] || l.toUpperCase()}
                </option>
              ))}
            </select>
          </Field>
          {["html", "md", "json"].includes(lang) && (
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
          {h.can("export") && (
            <button onClick={() => saveText(source, "Chatbob." + lang)}>
              <Download />
              {t("Herunterladen", "Download")}
            </button>
          )}
          {h.can("office") &&
            h.can("upload") &&
            (!d.origin?.local || h.local) && (
              <button
                disabled={running}
                onClick={() =>
                  h.open("newFile", { src: source, lang, title: "Chatbob" })
                }
              >
                <FileText />
                {t("Als Datei öffnen", "Open as file")}
              </button>
            )}
        </div>
        {origin && (
          <small>
            {t("Ausgangsdatei", "Source file")} · {origin.name} · v{origin.rev}
          </small>
        )}
        {!source.trim() && !running && (
          <div>
            <button
              onClick={() => {
                reset();
                language("json");
                set(demo());
                display("preview");
              }}
            >
              {t(
                "Beispiel laden · Interaktiver Kostenrechner",
                "Load example · Interactive cost calculator",
              )}
            </button>
          </div>
        )}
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
            ) : lang === "json" ? (
              <Calculator source={source} />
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
                  "Nur aktuelle Textdateien bis 256 KiB mit Nutzungs-, Download- und Exportrecht. Im Programm verfügbar unter",
                  "Current text files up to 256 KiB with use, download and export permissions. Access in the program with",
                )}{" "}
                <code>files["Daten.csv"]</code>
              </p>
              {list.error && <Issue error={list.error} />}
              {!selectable.length && (
                <small>
                  {t(
                    "Keine passenden Dateien in diesem Bereich.",
                    "No eligible files in this space.",
                  )}
                </small>
              )}
              {selectable.map((f) => (
                <CheckBox
                  key={f.id}
                  label={f.name + " · v" + f.rev}
                  disabled={
                    running ||
                    stale ||
                    (files.length >= 5 && !files.some((x) => x.id === f.id))
                  }
                  value={files.some(
                    (x) =>
                      x.id === f.id && x.rev === f.rev && x.name === f.name,
                  )}
                  onChange={(v) => {
                    if (running || (v && files.length >= 5)) return;
                    reset();
                    attach(
                      v
                        ? [...files, { id: f.id, rev: f.rev, name: f.name }]
                        : files.filter((x) => x.id !== f.id),
                    );
                  }}
                />
              ))}
            </details>
            {stale ? (
              <div className="row wrap">
                <span role="alert">
                  {t(
                    "Die Auswahl ist nicht mehr aktuell.",
                    "The selection is out of date.",
                  )}
                </span>
                <button
                  disabled={running}
                  onClick={() => {
                    reset();
                    attach([]);
                  }}
                >
                  {t("Auswahl zurücksetzen", "Clear selection")}
                </button>
              </div>
            ) : (
              !!files.length && (
                <small style={{ overflowWrap: "anywhere" }}>
                  {files.map((f) => f.name + " · v" + f.rev).join(" / ")}
                </small>
              )
            )}
            <div className="formbar">
              <CheckBox
                label={t(
                  "Code und Dateiauswahl für diesen Lauf geprüft",
                  "I reviewed this code and file selection",
                )}
                value={checked}
                disabled={running || stale || !source.trim()}
                onChange={(v) => void review(v)}
              />
              {running ? (
                <button onClick={() => controller.current?.abort()}>
                  <Square />
                  {t("Abbrechen", "Stop")}
                </button>
              ) : (
                <Action
                  className="primary"
                  disabled={!ready || !source.trim()}
                  onRun={execute}
                >
                  <Play />
                  {t("Isoliert ausführen", "Run in isolation")}
                </Action>
              )}
            </div>
            {checked && !running && (
              <small role="status">
                {ready && approval
                  ? t("Für einen Lauf geprüft", "Reviewed for one run") +
                    " · " +
                    approval.bytes +
                    " Bytes"
                  : t(
                      "Dateiauswahl wird geprüft …",
                      "Checking file selection…",
                    )}
              </small>
            )}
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
            {out.stdout && h.can("export") && (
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

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Download,
  FileUp,
  FileText,
  LockKeyhole,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import { ApiError, call, invalidate, saveText, t } from "./api";
import { Busy, CheckBox, Field, Find, Issue, Modal } from "./ui";
import { useHub } from "./state";
import "./import.css";

type Attachment = {
  key: string;
  name: string;
  row: number;
  options: { name: string; rev: number; local: boolean; token: string }[];
};
type Item = {
  kind: "chat" | "template";
  name: string;
  source: string;
  ignored: number;
  local: boolean;
};
type Candidate = Item & {
  index: number;
  duplicate: boolean;
  conflict: boolean;
  blocked?: boolean;
  settings?: {
    description?: string;
    format?: string;
    fields?: {
      mode?: "standard" | "learn" | "write" | "copy";
      tone?: string;
      audience?: string;
      length?: string;
      correction?: string;
    };
  };
  omitted?: number;
  leaf: number | null;
  files: Attachment[];
  rows: {
    role: "user" | "assistant" | "template";
    text: string;
    parent: number | null;
  }[];
};
type Preview = {
  entries: Candidate[];
  skipped: number;
  protected?: number;
  approval: string;
};
type Report = {
  created: number;
  skipped: number;
  protected?: number;
  unselected: number;
  entries: (Item & {
    status: "created" | "renamed" | "duplicate" | "conflict";
    id?: string;
    rows: number;
    files: number;
    linked: number;
  })[];
};
type Links = Record<string, string>;

function protectedWarning(count?: number) {
  if (!count) return null;
  return (
    <small role="status">
      {t(
        "Wegen möglicher Zugangsdaten ausgeschlossen",
        "Excluded due to possible credentials",
      )}{" "}
      · {count}.{" "}
      {t(
        "Entferne vertrauliche Angaben vor einem neuen Import.",
        "Remove confidential details before importing again.",
      )}
    </small>
  );
}

function reportFile(report: Report) {
  // Keep the downloadable report free of titles, texts and internal identifiers.
  return JSON.stringify(
    {
      created: report.created,
      skipped: report.skipped,
      protected: report.protected,
      unselected: report.unselected,
      entries: report.entries.map(
        ({ kind, source, status, rows, files, ignored, linked, local }, i) => ({
          number: i + 1,
          kind,
          source,
          status,
          rows,
          files,
          ignored,
          linked,
          local,
        }),
      ),
    },
    null,
    2,
  );
}

function ReportView({ report, close }: { report: Report; close: () => void }) {
  const h = useHub();
  const labels = {
    created: t("Übernommen", "Imported"),
    renamed: t("Mit neuem Namen übernommen", "Imported under a new name"),
    duplicate: t("Bereits importiert", "Already imported"),
    conflict: t("Namenskonflikt übersprungen", "Skipped name conflict"),
  };
  return (
    <div className="stack">
      <div role="status" className="row">
        <Check className="ok" />
        <strong>
          {report.created} {t("von", "of")} {report.entries.length}{" "}
          {t("privat übernommen", "imported privately")}
        </strong>
      </div>
      <div className="importReport scroll" tabIndex={0}>
        {report.entries.map((entry, i) => (
          <div className="entry" key={i}>
            <div className="entryName">
              <strong>{entry.name}</strong>
              <small>
                {labels[entry.status]} · {entry.source} ·{" "}
                {entry.kind === "chat"
                  ? entry.rows +
                    " " +
                    (entry.rows === 1
                      ? t("Nachricht", "message")
                      : t("Nachrichten", "messages"))
                  : t("Vorlage", "Template")}
              </small>
              {(entry.ignored > 0 || entry.files > 0) && (
                <small>
                  {entry.ignored}{" "}
                  {entry.ignored === 1
                    ? t("Beitrag ausgelassen", "message omitted")
                    : t("Beiträge ausgelassen", "messages omitted")}{" "}
                  · {entry.linked}/{entry.files}{" "}
                  {t("Anhänge zugeordnet", "attachments mapped")}
                </small>
              )}
            </div>
            {entry.id && entry.kind === "chat" && (
              <button
                type="button"
                aria-label={t("Chat öffnen", "Open chat") + " · " + entry.name}
                onClick={() => {
                  close();
                  h.select(entry.id!);
                }}
              >
                <ArrowRight />
              </button>
            )}
          </div>
        ))}
      </div>
      <span className="caption">
        {report.unselected} {t("nicht ausgewählt", "not selected")} ·{" "}
        {report.skipped} {t("unbekannt oder leer", "unknown or empty")}
      </span>
      {protectedWarning(report.protected)}
      <small>
        {t(
          "Der gespeicherte Bericht enthält nur Reihenfolge, Ergebnis und Zählwerte.",
          "The saved report includes only order, outcomes and counts.",
        )}
      </small>
      <div className="formbuttons">
        <button
          type="button"
          onClick={() => saveText(reportFile(report), "Chatbob-Import.json")}
        >
          <Download />
          {t("Bericht speichern", "Save report")}
        </button>
        <button type="button" className="primary" onClick={close}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}

function TextPreview({
  entry,
  links,
  map,
  selected,
}: {
  entry: Candidate;
  links: Links;
  map: (key: string, value: string) => void;
  selected: boolean;
}) {
  const roles = {
    user: t("Frage", "Question"),
    assistant: t("Antwort", "Answer"),
    template: t("Vorlage", "Template"),
  };
  const fields = entry.settings?.fields;
  const mode = fields?.mode;
  const details = [
    [t("Beschreibung", "Description"), entry.settings?.description],
    [t("Ausgabeformat", "Output format"), entry.settings?.format],
    [
      t("Modus", "Mode"),
      mode &&
        {
          standard: t("Standard", "Standard"),
          learn: t("Lernen", "Learning"),
          write: t("Schreiben", "Writing"),
          copy: t("Dateikopie", "File copy"),
        }[mode],
    ],
    [t("Ton", "Tone"), fields?.tone],
    [t("Zielgruppe", "Audience"), fields?.audience],
    [t("Länge", "Length"), fields?.length],
    [t("Korrektur", "Correction"), fields?.correction],
  ].filter(([, value]) => !!value);
  return (
    <section
      className="importText scroll"
      tabIndex={0}
      aria-label={t("Textvorschau", "Text preview")}
    >
      <h3 className="break">{entry.name}</h3>
      <small>
        {entry.source} · {entry.ignored}{" "}
        {entry.ignored === 1
          ? t("Beitrag ausgelassen", "message omitted")
          : t("Beiträge ausgelassen", "messages omitted")}
        {entry.local && " · " + t("Nur lokal", "Local only")}
      </small>
      {entry.rows.map((row, i) => (
        <div key={i} className="importLine">
          <small>
            {i + 1} · {roles[row.role]}
            {row.parent !== null &&
              row.parent !== i - 1 &&
              " · " + t("nach", "after") + " " + (row.parent + 1)}
            {entry.leaf === i && " · " + t("Aktiver Zweig", "Active branch")}
          </small>
          <p dir="auto">{row.text}</p>
        </div>
      ))}
      {!!details.length && (
        <dl className="importFields">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd dir="auto">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!entry.omitted && (
        <small>
          {t(
            "Bereits beim Export ausgelassene Anhänge",
            "Attachments omitted on export",
          )}{" "}
          · {entry.omitted}
        </small>
      )}
      {mode === "copy" && (
        <p className="caption">
          {entry.blocked
            ? t(
                "Die Dateivorlage benötigt eine passende private DOCX- oder PPTX-Datei sowie Office- und Exportrechte. Prüfe die Datei und öffne die Vorschau erneut.",
                "This file template requires a matching private DOCX or PPTX file and Office and export rights. Check the file and preview again.",
              )
            : t(
                "Für diese Vorlage ist eine Dateizuordnung erforderlich.",
                "This template requires a file mapping.",
              )}
        </p>
      )}
      {entry.files.length > 0 && (
        <div className="stack tight importFileLinks">
          <strong>{t("Anhänge zuordnen", "Map attachments")}</strong>
          <small>
            {t(
              "Nur eigene private Dateien mit identischem Inhalt. Die Auswahl verknüpft die angezeigte Version mit dem Chat.",
              "Only your existing private files with matching content. Selecting a file links this version to the chat.",
            )}
          </small>
          {entry.files.map((file) => (
            <Field key={file.key} label={file.row + 1 + " · " + file.name}>
              {file.options.length === 0 ? (
                <small>
                  {t("Kein geprüfter Treffer", "No verified match")}
                </small>
              ) : (
                <select
                  disabled={!selected}
                  value={links[file.key] || ""}
                  onChange={(e) => map(file.key, e.target.value)}
                >
                  <option value="">{t("Überspringen", "Skip")}</option>
                  {file.options.map((o) => (
                    <option key={o.token} value={o.token}>
                      {o.name} · v{o.rev}
                      {o.local ? " · " + t("Nur lokal", "Local only") : ""}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ))}
        </div>
      )}
    </section>
  );
}

function Wizard({ done }: { done: () => void }) {
  const h = useHub();
  const request = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState<"apply" | "preview">();
  const [selected, setSelected] = useState(new Set<number>());
  const [links, setLinks] = useState<Links>({});
  const [current, show] = useState(0);
  const [q, filter] = useState("");
  const [local, setLocal] = useState(true);
  const [context, setContext] = useState(false);
  const [skip, setSkip] = useState(false);
  const entries = preview?.entries || [];
  const chosen = entries.filter((item) => selected.has(item.index));
  const required = chosen.filter(
    (item) =>
      item.settings?.fields?.mode === "copy" &&
      !item.files.some((f) => links[f.key]),
  );
  const visible = entries.filter((item) =>
    item.name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const active = visible.find((item) => item.index === current) || visible[0];
  const close = () => {
    if (busy !== "apply") {
      request.current?.abort();
      done();
    }
  };
  useEffect(() => () => request.current?.abort(), []);
  function reset() {
    setSelected(new Set());
    setLinks({});
    filter("");
    show(0);
    setPreview(undefined);
    setLocal(true);
    setContext(false);
    setSkip(false);
    setError(undefined);
  }
  async function submit() {
    if (!file || request.current) return;
    if (file.size > 16 * 1024 * 1024) {
      setError(t("Die Datei überschreitet 16 MiB.", "File exceeds 16 MiB."));
      return;
    }
    const controller = (request.current = new AbortController());
    setBusy(preview ? "apply" : "preview");
    setError(undefined);
    try {
      const data = new FormData();
      data.append("file", file);
      if (!preview) {
        const result = await call<Preview>(
          "imports/preview",
          "POST",
          data,
          controller.signal,
        );
        if (!controller.signal.aborted) setPreview(result);
      } else {
        const linked = Object.fromEntries(
          chosen.flatMap((item) =>
            item.files
              .filter((f) => links[f.key])
              .map((f) => [f.key, links[f.key]]),
          ),
        );
        data.append(
          "choices",
          JSON.stringify({
            approval: preview.approval,
            selected: [...selected],
            conflicts: skip ? "skip" : "rename",
            local: h.local || local,
            context,
            links: linked,
          }),
        );
        const result = await call<Report>(
          "imports/apply",
          "POST",
          data,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setReport(result);
        setFile(undefined);
        reset();
        await invalidate("items", "chats");
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }
  const eligible = visible.filter((item) => !item.duplicate && !item.blocked);
  const heading = report
    ? t("Importbericht", "Import report")
    : preview
      ? t("Private Vorschau", "Private preview")
      : t("Chats und Vorlagen importieren", "Import chats and templates");
  const expired =
    error instanceof ApiError && [409, 428].includes(error.status);
  return (
    <Modal
      title={heading}
      close={close}
      size={preview ? "wide importDialog" : "medium importDialog"}
    >
      {report ? (
        <ReportView report={report} close={done} />
      ) : (
        <div className="stack" inert={busy === "apply"}>
          {!preview ? (
            <>
              <p>
                {t(
                  "Wähle einen Export aus Chatbob, ChatGPT oder Open WebUI. Dein Chatbob-Server liest die gesamte Datei für die Vorschau. Die Auswahl wird erst nach Bestätigung gespeichert.",
                  "Choose a Chatbob, ChatGPT or Open WebUI export. Your Chatbob server reads the entire file to show the preview. Selected items are saved after confirmation.",
                )}
              </p>
              <Field
                label={t(
                  "JSON oder ZIP bis 16 MiB",
                  "JSON or ZIP up to 16 MiB",
                )}
                hint={t(
                  "Große Archive bitte auf die gewünschten JSON-Dateien reduzieren.",
                  "For large archives, choose individual JSON files.",
                )}
              >
                <input
                  type="file"
                  accept=".json,.zip,application/json,application/zip"
                  disabled={!!busy}
                  onChange={(e) => {
                    setFile(e.currentTarget.files?.[0]);
                    setError(undefined);
                  }}
                />
              </Field>
              <p className="caption row">
                <ShieldCheck />
                {t(
                  "Der Import ruft keine KI-Dienste auf. Er übernimmt Texte ohne Kontoeinstellungen, Berechtigungen oder Werkzeugkonfigurationen.",
                  "No AI services are contacted. Only text is imported, without account settings, permissions or tool configuration.",
                )}
              </p>
            </>
          ) : (
            <>
              <p className="caption">
                {t(
                  "Das Dateiformat belegt die Herkunft nicht. Prüfe die Texte auf vertrauliche Daten und fremde Anweisungen. Eingebettete Dateien und Systembeiträge bleiben außen vor.",
                  "The file format does not verify its source. Review texts for sensitive data and untrusted instructions. Embedded files and system messages are excluded.",
                )}
              </p>
              <div className="importPicker">
                <div className="stack tight">
                  <Find
                    value={q}
                    onChange={filter}
                    placeholder={t("Titel suchen", "Search titles")}
                  />
                  <div className="spread wrap">
                    <button
                      type="button"
                      className="link"
                      disabled={!eligible.length}
                      onClick={() =>
                        setSelected(
                          new Set([
                            ...selected,
                            ...eligible.map((item) => item.index),
                          ]),
                        )
                      }
                    >
                      {q
                        ? t("Treffer auswählen", "Select results")
                        : t("Alle auswählen", "Select all")}
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      disabled={!selected.size}
                      onClick={() => setSelected(new Set())}
                    >
                      {t("Auswahl leeren", "Clear selection")}
                    </button>
                  </div>
                  <div
                    className="importList scroll"
                    aria-label={t("Einträge", "Entries")}
                  >
                    {visible.length === 0 && (
                      <p className="caption">
                        {t("Keine passenden Titel", "No matching titles")}
                      </p>
                    )}
                    {visible.map((item) => (
                      <div
                        key={item.index}
                        className={
                          "row importItem" + (active === item ? " current" : "")
                        }
                      >
                        <input
                          type="checkbox"
                          aria-label={item.name}
                          disabled={item.duplicate || item.blocked}
                          checked={selected.has(item.index)}
                          onChange={(e) => {
                            const next = new Set(selected);
                            if (e.target.checked) next.add(item.index);
                            else next.delete(item.index);
                            setSelected(next);
                            show(item.index);
                          }}
                        />
                        <button
                          type="button"
                          aria-pressed={active === item}
                          className="quiet"
                          onClick={() => show(item.index)}
                        >
                          {item.kind === "chat" ? (
                            <MessageSquare />
                          ) : (
                            <FileText />
                          )}
                          <span className="break">
                            {item.name}
                            <small>
                              {item.source} ·{" "}
                              {item.kind === "chat"
                                ? item.rows.length +
                                  " " +
                                  (item.rows.length === 1
                                    ? t("Nachricht", "message")
                                    : t("Nachrichten", "messages"))
                                : t("Vorlage", "Template")}
                            </small>
                            {item.files.length > 0 && (
                              <small>
                                {item.files.length}{" "}
                                {item.files.length === 1
                                  ? t("Anhang", "attachment")
                                  : t("Anhänge", "attachments")}
                              </small>
                            )}
                            {item.blocked ? (
                              <small>
                                {t(
                                  "Datei oder Freigabe fehlt",
                                  "File or permission missing",
                                )}
                              </small>
                            ) : item.duplicate ? (
                              <small>
                                {t("Bereits importiert", "Already imported")}
                              </small>
                            ) : item.conflict ? (
                              <small className="accent">
                                {t("Gleicher Name", "Same name")}
                              </small>
                            ) : null}
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
                {active && (
                  <TextPreview
                    key={active.index}
                    entry={active}
                    links={links}
                    selected={selected.has(active.index)}
                    map={(key, value) => setLinks({ ...links, [key]: value })}
                  />
                )}
              </div>
              <div className="stack tight">
                {protectedWarning(preview.protected)}
                {!!required.length && (
                  <small role="status">
                    {t("Bitte Datei zuordnen", "Map a file first")} ·{" "}
                    {required[0].name}
                  </small>
                )}
                {preview.skipped > 0 && (
                  <small>
                    {preview.skipped}{" "}
                    {t(
                      "unbekannte oder leere Einträge werden ausgelassen.",
                      "unknown or empty entries will be skipped.",
                    )}
                  </small>
                )}
                {entries.some((item) => item.conflict) && (
                  <Field label={t("Bei gleichem Namen", "When a name exists")}>
                    <select
                      value={skip ? "skip" : "rename"}
                      onChange={(e) => setSkip(e.target.value === "skip")}
                    >
                      <option value="rename">
                        {t("Mit Nummer ergänzen", "Append a number")}
                      </option>
                      <option value="skip">{t("Überspringen", "Skip")}</option>
                    </select>
                  </Field>
                )}
                <CheckBox
                  label={t(
                    "Nur lokale Modelle zulassen",
                    "Allow local models only",
                  )}
                  value={h.local || local}
                  onChange={setLocal}
                  disabled={h.local}
                />
                {entries.some((item) => item.kind === "chat") && (
                  <CheckBox
                    label={t(
                      "Importierte Beiträge beim Weiterschreiben als KI-Kontext verwenden",
                      "Include imported messages as AI context when continuing a chat",
                    )}
                    value={context}
                    onChange={setContext}
                  />
                )}
                <small>
                  {t(
                    "Alle Einträge bleiben privat. Bereits lokale Inhalte bleiben lokal. Andere Chats greifen bei der Verlaufssuche nicht darauf zu.",
                    "All items stay private. Existing local restrictions are preserved. Other chats cannot find these messages through history search.",
                  )}
                </small>
              </div>
            </>
          )}
          {!!error && <Issue error={error} />}
          {busy && (
            <Busy
              text={
                busy === "apply"
                  ? t("Wird gespeichert …", "Saving…")
                  : t("Export wird gelesen …", "Reading export…")
              }
            />
          )}
          <div className="formbuttons">
            {preview && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => {
                  reset();
                  setFile(undefined);
                }}
              >
                {t("Andere Datei", "Choose another file")}
              </button>
            )}
            <button type="button" disabled={busy === "apply"} onClick={close}>
              {t("Abbrechen", "Cancel")}
            </button>
            {expired ? (
              <button
                type="button"
                className="primary"
                disabled={!!busy}
                onClick={() => {
                  reset();
                  setFile(undefined);
                }}
              >
                {t("Neu prüfen", "Review again")}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={
                  !!busy ||
                  !file ||
                  (!!preview && (!selected.size || !!required.length))
                }
                onClick={submit}
              >
                {preview ? (
                  <>
                    <LockKeyhole />
                    {selected.size} {t("privat übernehmen", "import privately")}
                  </>
                ) : (
                  <>
                    {t("Vorschau öffnen", "Open preview")}
                    <ArrowRight />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function ImportChats() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        <FileUp />
        {t("Chats und Vorlagen importieren", "Import chats and templates")}
      </button>
      {open && <Wizard done={() => setOpen(false)} />}
    </>
  );
}

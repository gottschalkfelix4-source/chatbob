import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FileSpreadsheet } from "lucide-react";
import { call, t, lang, type Obj } from "./api";
import { useHub } from "./state";
import { Action, Busy, CheckBox, Field, Issue, Modal } from "./ui";
import "./csv-import.css";

export type Entry = { file: File; options?: Obj };
type ImportProps = {
  files: File[];
  accept: (entries: Entry[]) => void | Promise<void>;
  close: () => void;
};
const defaults = () => ({
  encoding: "auto",
  delimiter: "auto",
  decimal: lang === "de" ? "," : ".",
  headers: true,
  infer: { "*": "auto" },
});
const names = (): Obj => ({
  auto: t("Automatisch", "Automatic"),
  number: t("Zahl", "Number"),
  date: t("Datum", "Date"),
  boolean: t("Wahr/Falsch", "True/false"),
  text: t("Text", "Text"),
});
const delimiters = (): Obj => ({
  auto: t("Automatisch", "Automatic"),
  ";": t("Semikolon", "Semicolon"),
  ",": t("Komma", "Comma"),
  "\t": t("Tabulator", "Tab"),
  "|": t("Senkrechter Strich", "Vertical bar"),
});
const encodings = (): Obj => ({
  auto: t("Automatisch", "Automatic"),
  "utf-8": "UTF-8",
  "utf-8-sig": "UTF-8 mit BOM",
  cp1252: "Windows-1252",
  "iso-8859-1": "ISO-8859-1",
});
const warnings = (data: Obj) =>
  [
    data.options.encoding === "cp1252" &&
      t(
        "Windows-1252 erkannt. Prüfe Umlaute und Sonderzeichen.",
        "Windows-1252 detected. Review accents and special characters.",
      ),
    data.width === 1 &&
      t(
        "Nur eine Spalte erkannt. Prüfe das Trennzeichen.",
        "Only one column detected. Check the delimiter.",
      ),
    data.irregular === 1 &&
      t(
        "Eine Zeile hat weniger Felder als andere.",
        "One row has fewer fields than others.",
      ),
    data.irregular > 1 &&
      data.irregular +
        t(
          " Zeilen enthalten weniger Felder als andere.",
          " rows have fewer fields than others.",
        ),
    data.expressions === 1 &&
      t(
        "Eine mögliche Formel bleibt Text. Wähle für Excel den sicheren Export.",
        "One possible formula remains text. Choose safe export for Excel.",
      ),
    data.expressions > 1 &&
      data.expressions +
        t(
          " mögliche Formeln bleiben Text. Nutze zum Öffnen in Excel den sicheren Export. Die Originaldatei bleibt unverändert.",
          " possible formulas remain text. Use safe export for opening in Excel. The original file stays unchanged.",
        ),
    data.mismatches === 1 &&
      t(
        "Ein Wert passt nicht zum Spaltentyp und bleibt Text.",
        "One value does not match the column type and will be kept as text.",
      ),
    data.mismatches > 1 &&
      data.mismatches +
        t(
          " Werte passen nicht zum Spaltentyp und bleiben als Text erhalten.",
          " values do not match their column type and will be kept as text.",
        ),
  ].filter(Boolean);
function choices(options: Obj) {
  return Object.entries(options).map(([v, n]) => (
    <option key={v} value={v}>
      {n}
    </option>
  ));
}

function Review({
  file,
  step,
  count,
  accept,
  close,
}: {
  file: File;
  step: number;
  count: number;
  accept: (options: Obj) => Promise<void>;
  close: () => void;
}) {
  const [opts, set] = useState<Obj>(defaults),
    [data, setData] = useState<Obj>(),
    [pending, waiting] = useState(true),
    [error, issue] = useState<unknown>();
  const types = names(),
    hints = opts.infer;
  const activeOptions = useRef(opts);
  function update(change: Obj) {
    waiting(true);
    issue(undefined);
    activeOptions.current = { ...opts, ...change };
    set(activeOptions.current);
  }
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const payload = new FormData();
      payload.append("file", file);
      payload.append("options", JSON.stringify(opts));
      void call<Obj>("csv/preview", "POST", payload, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted && activeOptions.current === opts) {
            setData(result);
            waiting(false);
          }
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted && activeOptions.current === opts) {
            issue(e);
            setData(undefined);
            waiting(false);
          }
        });
    }, 160);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [opts, file]);
  const first = data?.sample[0] || [];
  const start = opts.headers ? 1 : 0;
  return (
    <div className="csvImport stack">
      <div className="csvFile">
        <FileSpreadsheet />
        <strong>{file.name}</strong>
        {count > 1 && (
          <small>
            {step + 1} / {count}
          </small>
        )}
      </div>
      <div className="csvControls">
        <Field label={t("Zeichensatz", "Encoding")}>
          <select
            value={opts.encoding}
            onChange={(e) => update({ encoding: e.target.value })}
          >
            {choices(encodings())}
          </select>
        </Field>
        <Field label={t("Trennzeichen", "Delimiter")}>
          <select
            value={opts.delimiter}
            onChange={(e) =>
              update({ delimiter: e.target.value, infer: { "*": hints["*"] } })
            }
          >
            {choices(delimiters())}
          </select>
        </Field>
        <Field label={t("Dezimalzeichen", "Decimal mark")}>
          <select
            value={opts.decimal}
            onChange={(e) => update({ decimal: e.target.value })}
          >
            <option value=",">1.234,56</option>
            <option value=".">1,234.56</option>
          </select>
        </Field>
        <Field
          label={t("Datentyp für alle Spalten", "Data type for all columns")}
        >
          <select
            value={hints["*"]}
            onChange={(e) => update({ infer: { "*": e.target.value } })}
          >
            {choices(types)}
          </select>
        </Field>
      </div>
      <CheckBox
        label={t(
          "Erste Zeile als Kopfzeile verwenden",
          "First row contains headers",
        )}
        value={opts.headers}
        onChange={(headers) => update({ headers })}
      />
      <div aria-live="polite" aria-busy={pending}>
        {error != null ? (
          <Issue error={error} />
        ) : !data ? (
          <Busy />
        ) : (
          <>
            <p className="csvStats">
              {data.rows} {t("Zeilen", "rows")} · {data.width}{" "}
              {t("Spalten", "columns")} · {encodings()[data.options.encoding]} ·{" "}
              {delimiters()[data.options.delimiter]}
            </p>
            {warnings(data).map((msg) => (
              <p className="csvWarning" key={String(msg)}>
                {msg}
              </p>
            ))}
            <div
              className="csvViewport"
              tabIndex={0}
              role="region"
              aria-label={t("Importvorschau", "Import preview")}
            >
              <table>
                <caption>
                  {t("Vorschau der ersten", "Preview of the first")}{" "}
                  {data.sample.length}{" "}
                  {t(
                    "Zeilen. Wähle den Datentyp über jeder Spalte.",
                    "rows. Select a data type above each column.",
                  )}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    {data.columns.map((col: Obj, j: number) => {
                      const label = (opts.headers && first[j]?.raw) || col.id;
                      return (
                        <th scope="col" key={col.id}>
                          <span title={label}>{label}</span>
                          <select
                            aria-label={
                              t("Datentyp für Spalte ", "Type of column ") +
                              col.id
                            }
                            value={hints[col.id] || hints["*"]}
                            onChange={(e) =>
                              update({
                                infer: { ...hints, [col.id]: e.target.value },
                              })
                            }
                          >
                            {choices(types)}
                          </select>
                          <small>
                            {Object.entries(col.counts)
                              .map(([kind, n]) => n + " " + types[kind])
                              .join(" · ") || "–"}
                          </small>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {data.sample.slice(start).map((row: Obj[], i: number) => (
                    <tr key={i}>
                      <th scope="row">{i + start + 1}</th>
                      {data.columns.map((col: Obj, j: number) => {
                        const cell = row[j];
                        return (
                          <td
                            key={col.id}
                            title={
                              cell
                                ? types[cell.type] + " · " + cell.value
                                : undefined
                            }
                          >
                            {cell?.raw}
                            {cell?.short ? "…" : ""}
                            {cell?.expression && (
                              <small>{t("Als Text", "Kept as text")}</small>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <small>
        {t(
          "Die Vorschau läuft auf diesem Server. Die Dateien werden erst mit der letzten Bestätigung gespeichert. Führende Nullen bleiben als Text erhalten.",
          "Preview runs on this server. Files are saved after the last confirmation. Leading zeros are kept as text.",
        )}
      </small>
      <div className="formbuttons">
        <button onClick={close}>{t("Abbrechen", "Cancel")}</button>
        <Action
          disabled={!data || pending}
          className="primary"
          onRun={async () => {
            if (data) await accept(data.options);
          }}
        >
          {step + 1 < count
            ? t("Nächste Datei", "Next file")
            : t("Importieren", "Import")}
          <ArrowRight />
        </Action>
      </div>
    </div>
  );
}

export function CsvDialog({ files, accept, close }: ImportProps) {
  const tables = useMemo(
    () => files.filter((f) => /\.(csv|tsv)$/i.test(f.name)),
    [files],
  );
  const [chosen, select] = useState<Obj[]>([]);
  const step = chosen.length;
  return (
    <Modal
      title={t("CSV und TSV importieren", "Import CSV and TSV")}
      close={close}
      size="wide"
    >
      {tables.length > 0 ? (
        <Review
          key={step}
          file={tables[step]}
          step={step}
          count={tables.length}
          close={close}
          accept={async (options) => {
            const imports = [...chosen, options];
            if (imports.length < tables.length) {
              select(imports);
              return;
            }
            let index = 0;
            await accept(
              files.map((file) =>
                /\.(csv|tsv)$/i.test(file.name)
                  ? { file, options: imports[index++] }
                  : { file },
              ),
            );
            close();
          }}
        />
      ) : (
        <Issue
          error={t("Keine Texttabelle ausgewählt", "No text table selected")}
        />
      )}
    </Modal>
  );
}

export default function CsvImport({ d }: { d: Obj }) {
  const h = useHub();
  return <CsvDialog files={d.files} accept={d.accept} close={h.close} />;
}

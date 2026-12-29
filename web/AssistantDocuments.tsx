import { useState, useRef, useEffect } from "react";
import { ArrowRight, Copy, FileText, LockKeyhole } from "lucide-react";
import { useHub } from "./state";
import {
  type Item,
  type List,
  type Obj,
  call,
  post,
  useData,
  invalidate,
  t,
  good,
} from "./api";
import { Modal, Field, Busy, Issue, CheckBox } from "./ui";
import { type InputSpec } from "./templateFields";

type FormInfo = { fields: InputSpec[]; source: Obj; stamp: string };
type Plan = {
  name: string;
  source: Obj;
  changes: { target: string; slide?: number; before: string; value: string }[];
  warnings: string[];
  approval: string;
};
const allowed = (item: Item) =>
  ["docx", "pptx"].includes(item.meta.ext) &&
  item.actions.includes("use") &&
  !item.expires;
export const canFill = (item: Item) =>
  allowed(item) &&
  item.actions.includes("edit") &&
  item.actions.includes("download");

function locationLabel(target: string, slide?: number) {
  if (slide)
    return (
      t("Folie ", "Slide ") +
      slide +
      " · " +
      t("Textfeld ", "Text box ") +
      target.split(".")[1]
    );
  const cell = /^T(\d+)\.R(\d+)C(\d+)\.P(\d+)$/.exec(target);
  if (cell)
    return (
      t("Tabelle ", "Table ") +
      cell[1] +
      " · " +
      t("Zeile ", "Row ") +
      cell[2] +
      " · " +
      t("Spalte ", "Column ") +
      cell[3] +
      " · " +
      t("Absatz ", "Paragraph ") +
      cell[4]
    );
  return /^P\d+$/.test(target)
    ? t("Absatz ", "Paragraph ") + target.slice(1)
    : target;
}

function starter(file: Item, copy: boolean) {
  const slide = file.meta.ext === "pptx";
  const title = file.name.replace(/\.[^.]+$/, "").slice(0, 164);
  const prompt = slide
    ? t(
        "Erstelle eine neue PowerPoint-Präsentation. Nutze die hinterlegte Präsentation als Gliederung für die Folien.",
        "Create a new PowerPoint presentation. Use the fixed reference presentation as the outline for the slides.",
      )
    : t(
        "Erstelle ein neues Word-Dokument. Nutze das hinterlegte Dokument als Gliederung für die Abschnitte.",
        "Create a new Word document. Use the fixed reference document as the outline for the sections.",
      );
  return {
    name:
      title +
      (copy
        ? t(" · Ausfüllvorlage", " · Form")
        : t(" · Zeitraum", " · Period")),
    local: !!file.local,
    meta: {
      description: copy
        ? t(
            "Felder lokal ausfüllen und eine neue Kopie speichern.",
            "Fill the fields locally and save a new copy.",
          )
        : t(
            "Gliederung wiederverwenden und aktuelle Daten für einen Zeitraum auswerten.",
            "Reuse the outline and summarize new data for a date range.",
          ),
      fields: { mode: copy ? "copy" : "standard" },
      files: [{ id: file.id, rev: file.rev }],
      text: copy
        ? t(
            "Aus den markierten Feldern eine neue Kopie erstellen.",
            "Create a copy using the marked fields.",
          )
        : prompt +
          "\n" +
          t(
            "Werte ausschließlich die Datenquelle „{{Datenquelle:file}}“ für {{Zeitraum:period}} aus. Übernimm keine alten Zahlen aus der Referenz. Belege die Aussagen mit Fundstellen und nenne fehlende Daten.",
            "Use only the data in “{{Data source:file}}” for {{Period:period}}. Do not copy old figures from the reference. Cite the source locations and identify missing data.",
          ),
      format: copy
        ? ""
        : slide
          ? t(
              "Kurze Folientitel, Kernaussagen und Fazit",
              "Short slide titles, key findings and conclusion",
            )
          : t(
              "Überschriften, Ergebnisübersicht und Fazit",
              "Headings, summary and conclusion",
            ),
    },
  };
}

export function CopySummary({
  refFile,
  ready,
}: {
  refFile?: Obj;
  ready?: (ok: boolean) => void;
}) {
  const status = useData<{ fields: InputSpec[] }>(
    refFile?.id && refFile.rev
      ? "assistants/document-fields/" + refFile.id + "?rev=" + refFile.rev
      : "",
  );
  const valid = !!(
    refFile &&
    status.data &&
    !status.error &&
    !status.isFetching
  );
  useEffect(() => {
    ready?.(valid);
  }, [valid, ready, refFile?.id, refFile?.rev]);
  if (!refFile)
    return (
      <small>
        {t(
          "Eine Word- oder PowerPoint-Datei mit Feldern auswählen.",
          "Choose a Word or PowerPoint file containing fields.",
        )}
      </small>
    );
  if (status.error) return <Issue error={status.error} />;
  if (!valid || !status.data) return <Busy />;
  return (
    <div className="studioFieldList stack tight">
      <strong>
        {t("Erkannte Felder", "Detected fields")} · {status.data.fields.length}
      </strong>
      <div className="row wrap">
        {status.data.fields.map((f) => (
          <span key={f.key}>{f.name}</span>
        ))}
      </div>
    </div>
  );
}

export function FromDocument() {
  const h = useHub();
  const list = useData<List>("items?kind=file&limit=500");
  const [picked, pick] = useState(""),
    [copy, mode] = useState(false),
    [ready, allow] = useState(false);
  const available = list.data?.items.filter(allowed) || [];
  const file = available.find((f) => f.id === picked);
  const localOK = !!(
    file &&
    canFill(file) &&
    h.can("upload") &&
    h.can("export")
  );
  const next = () => {
    if (file) h.open("template", { o: starter(file, copy) });
  };
  return (
    <Modal
      title={t("Vorlage aus Datei", "Template from file")}
      size="medium"
      close={h.close}
    >
      <div className="stack">
        <Field
          label={t("Vorlagendatei", "Template file")}
          hint={t(
            "Die ausgewählte Version bleibt als Referenz erhalten.",
            "The selected version stays pinned as the reference.",
          )}
        >
          <select
            value={picked}
            onChange={(e) => {
              pick(e.target.value);
              allow(false);
              mode(false);
            }}
          >
            <option value="">
              {t("Word oder PowerPoint auswählen", "Choose Word or PowerPoint")}
            </option>
            {available.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} · v{f.rev}
                {f.local ? " · " + t("Nur lokal", "Local only") : ""}
              </option>
            ))}
          </select>
        </Field>
        {list.error ? (
          <Issue error={list.error} />
        ) : !list.data ? (
          <Busy />
        ) : !available.length ? (
          <p>
            {t(
              "Lade zuerst eine DOCX- oder PPTX-Datei in die Bibliothek.",
              "First add a DOCX or PPTX file to the library.",
            )}
          </p>
        ) : null}
        <fieldset className="studioModes">
          <legend>{t("Verwendung", "Use")}</legend>
          <label className="check">
            <input
              type="radio"
              name="documentMode"
              checked={!copy}
              onChange={() => mode(false)}
            />
            <span>
              <strong>{t("Mit KI neu erstellen", "Generate with AI")}</strong>
              <small>
                {t(
                  "Bei jeder Verwendung Datenquelle und Zeitraum wählen. Die KI erhält Textauszüge. Das neue Dokument hat eine eigene Gestaltung.",
                  "Choose a data source and date range each time. The model receives text excerpts. The new document has its own layout.",
                )}
              </small>
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="documentMode"
              checked={copy}
              disabled={!localOK}
              onChange={() => mode(true)}
            />
            <span>
              <strong>
                {t("Felder lokal ausfüllen", "Fill fields locally")}
              </strong>
              <small>
                {t(
                  "Platzhalter wie {{Thema}} oder {{Zeitraum:period}} direkt in einer Kopie ersetzen. Ohne KI oder externen Versand.",
                  "Replace placeholders such as {{Topic}} or {{Period:period}} in a copy. No AI or external transfer.",
                )}
              </small>
            </span>
          </label>
        </fieldset>
        {file && !localOK && (
          <small>
            {t(
              "Lokales Ausfüllen erfordert Bearbeiten und Herunterladen sowie Upload und Export.",
              "Filling locally requires edit, download, upload and export rights.",
            )}
          </small>
        )}
        {copy && <CopySummary refFile={file} ready={allow} />}
        <div className="formbuttons">
          <button
            type="button"
            className="primary"
            onClick={next}
            disabled={!file || (copy && (!ready || !localOK))}
          >
            {t("Vorlage vorbereiten", "Prepare template")}
            <ArrowRight />
          </button>
        </div>
      </div>
    </Modal>
  );
}

function FillFields({
  fields,
  values,
  set,
}: {
  fields: InputSpec[];
  values: Map<string, string>;
  set: (key: string, v: string) => void;
}) {
  return fields.map((f) => {
    const value = values.get(f.key) || "";
    const update = (v: string) => set(f.key, v);
    if (f.type === "period") {
      const [from = "", to = ""] = value.split(" – ");
      return (
        <div className="cols" key={f.key}>
          <Field label={f.name + " · " + t("Von", "From")}>
            <input
              type="date"
              required
              value={from}
              onChange={(e) => update(e.target.value + " – " + to)}
            />
          </Field>
          <Field label={f.name + " · " + t("Bis", "To")}>
            <input
              type="date"
              required
              min={from}
              value={to}
              onChange={(e) => update(from + " – " + e.target.value)}
            />
          </Field>
        </div>
      );
    }
    return (
      <Field key={f.key} label={f.name}>
        {f.type === "choice" ? (
          <select
            required
            value={value}
            onChange={(e) => update(e.target.value)}
          >
            <option value="">{t("Bitte auswählen", "Choose")}</option>
            {f.options.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        ) : (
          <input
            required
            value={value}
            type={f.type === "date" ? "date" : "text"}
            inputMode={f.type === "number" ? "decimal" : undefined}
            onChange={(e) => update(e.target.value)}
            maxLength={600}
          />
        )}
      </Field>
    );
  });
}

export function FillCopy({ o }: { o: Item }) {
  const h = useHub(),
    base = "assistants/" + o.id + "/",
    version = { rev: o.rev, release: o.releaseId };
  const [schema, load] = useState<FormInfo>(),
    [error, fail] = useState<unknown>();
  const [values, set] = useState(new Map<string, string>()),
    [name, rename] = useState("");
  const [plan, preview] = useState<Plan>(),
    [ack, accept] = useState(false),
    [busy, wait] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    const request = new AbortController();
    mounted.current = true;
    void call<FormInfo>(
      base + "document-fields",
      "POST",
      version,
      request.signal,
    )
      .then((result) => {
        if (request.signal.aborted) return;
        load(result);
        rename(
          result.source.name.replace(/\.[^.]+$/, "").slice(0, 120) +
            t(" · Ausgefüllt", " · Filled"),
        );
      })
      .catch((e) => {
        if (!request.signal.aborted) fail(e);
      });
    return () => {
      mounted.current = false;
      request.abort();
    };
  }, [o.id, o.rev, o.releaseId]);
  const ready =
    !!schema?.fields.every((f) => {
      const value = values.get(f.key)?.trim();
      if (!value) return false;
      if (f.type === "period") {
        const [from, to] = value.split(" – ");
        return !!from && !!to && from <= to;
      }
      return true;
    }) && !!name.trim();
  const submit = async () => {
    if (!schema || busy || !ready) return;
    wait(true);
    fail(undefined);
    try {
      const payload = {
        ...version,
        stamp: schema.stamp,
        values: Object.fromEntries(values),
        name,
      };
      if (!plan) {
        const result = await post<Plan>(base + "preview-copy", payload);
        if (mounted.current) preview(result);
      } else {
        const { file } = await post<{ file: Item }>(base + "apply-copy", {
          ...payload,
          approval: plan.approval,
          reviewed: true,
          ack,
        });
        await invalidate("items", "files");
        if (mounted.current) {
          good(t("Kopie gespeichert", "Copy saved") + " · " + file.name);
          h.close();
          h.show({ ...file, ext: file.meta.ext });
        }
      }
    } catch (e) {
      if (mounted.current) fail(e);
    } finally {
      if (mounted.current) wait(false);
    }
  };
  const info = schema?.source;
  return (
    <Modal
      title={o.name}
      size="medium studioDialog"
      close={() => {
        if (
          !busy &&
          (!values.size ||
            confirm(
              t(
                "Eingaben für die Kopie verwerfen?",
                "Discard the values for this copy?",
              ),
            ))
        )
          h.close();
      }}
    >
      <form
        className="stack"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          if (!plan) void submit();
        }}
      >
        <strong className="row">
          <LockKeyhole />
          {t("Lokal ausfüllen · ohne KI", "Fill locally · no AI")}
        </strong>
        {!error && !schema ? <Busy /> : null}
        {schema && info && (
          <fieldset disabled={busy} className="studioCopyForm stack">
            <div className="stack tight">
              <span className="row break">
                <FileText />
                {info.name} · v{info.rev}
                {info.current !== info.rev
                  ? " · " + t("Aktuell", "Latest") + " v" + info.current
                  : ""}
              </span>
              <small>
                {info.local
                  ? t("Dauerhaft nur lokal", "Permanently local")
                  : t(
                      "Keine Übertragung an einen Dienst",
                      "No transfer to a service",
                    )}
              </small>
            </div>
            {plan ? (
              <div className="stack tight">
                <h3>{plan.name}</h3>
                <p>
                  {t(
                    "Änderungen in der neuen Kopie",
                    "Changes in the new copy",
                  )}{" "}
                  · {plan.changes.length}
                </p>
                <div className="studioDiff scroll" tabIndex={0}>
                  {plan.changes.map((c) => (
                    <div key={c.target} className="stack tight">
                      <small>{locationLabel(c.target, c.slide)}</small>
                      <del>{c.before}</del>
                      <span>{c.value}</span>
                    </div>
                  ))}
                </div>
                {plan.warnings.length > 0 && (
                  <>
                    <ul>
                      {plan.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                    <CheckBox
                      label={t(
                        "Formathinweise geprüft",
                        "Reviewed formatting notes",
                      )}
                      value={ack}
                      onChange={accept}
                    />
                  </>
                )}
              </div>
            ) : (
              <>
                <FillFields
                  fields={schema.fields}
                  values={values}
                  set={(key, v) => set(new Map(values).set(key, v))}
                />
                <Field
                  label={
                    t("Name der Kopie", "Copy name") + " (." + info.ext + ")"
                  }
                >
                  <input
                    required
                    maxLength={150}
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                  />
                </Field>
              </>
            )}
            <p className={info.project ? "studioScope" : ""}>
              {info.project
                ? t("Speicherort im Projekt „", "Destination in project “") +
                  info.projectName +
                  t(
                    "“. Mitglieder mit Leserechten sehen auch die eingesetzten Werte.",
                    "”. Members with read access can see the inserted values.",
                  )
                : t(
                    "Speicherort in deiner privaten Bibliothek.",
                    "Destination in your private library.",
                  )}{" "}
              {t(
                "Die Vorlage bleibt unverändert.",
                "The template is unchanged.",
              )}
            </p>
          </fieldset>
        )}
        {!!error && <Issue error={error} />}
        {schema && (
          <div className="formbuttons">
            {plan ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    preview(undefined);
                    accept(false);
                    fail(undefined);
                  }}
                >
                  {t("Zurück", "Back")}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy || (!!plan.warnings.length && !ack)}
                  onClick={() => void submit()}
                >
                  <Copy />
                  {t("Kopie speichern", "Save copy")}
                </button>
              </>
            ) : (
              <button
                type="submit"
                className="primary"
                disabled={busy || !ready}
              >
                {t("Kopie prüfen", "Review copy")}
                <ArrowRight />
              </button>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}

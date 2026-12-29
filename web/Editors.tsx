import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Heading1,
  Link,
  MessageSquare,
  ImagePlus,
  Table2,
  Plus,
  ChevronLeft,
  ChevronRight,
  Copy,
  Presentation,
  ArrowUp,
  ArrowDown,
  RotateCw,
  Highlighter,
  FileText,
  MoveLeft,
  MoveRight,
} from "lucide-react";
import { type EditorProps } from "./Grid";
import { Drop, Icon, Field, Modal, Find } from "./ui";
import PdfPages from "./PdfPages";
import OfficeStatus from "./OfficeStatus";
import { Rich } from "./Answer";
import { StaticHtml } from "./Code";
import { useHub } from "./state";
import {
  call,
  t,
  type Obj,
  type Item,
  type List,
  type Ref,
  useData,
} from "./api";
function Write({
  value,
  commit,
  label,
  disabled = false,
}: {
  value: string;
  commit: (s: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const [text, type] = useState(value);
  useEffect(() => type(value), [value]);
  return (
    <textarea
      readOnly={disabled}
      aria-label={label}
      value={text}
      rows={Math.min(14, Math.max(2, text.split("\n").length))}
      onChange={(e) => type(e.target.value)}
      onBlur={() => {
        if (value !== text) commit(text);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          type(value);
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
          e.currentTarget.blur();
      }}
    />
  );
}
function PickImage({
  set,
  close,
}: {
  set: (s: string) => void;
  close: () => void;
}) {
  const { data } = useData<List>("items?kind=file");
  return (
    <Modal title={t("Bild wählen", "Select image")} close={close}>
      <div className="choiceList">
        {data?.items
          .filter((f) => f.meta.type === "image")
          .map((f) => (
            <div key={f.id} className="entry">
              <button
                className="grow"
                onClick={() => {
                  set(f.id);
                  close();
                }}
              >
                <ImagePlus />
                {f.name}
              </button>
            </div>
          ))}
        <small>
          {t(
            "Eigene Bilder im selben Projekt können eingefügt werden.",
            "You can insert your own images from the same project.",
          )}
        </small>
      </div>
    </Modal>
  );
}
export function Word({
  v,
  anchor,
  select,
  apply,
  editable,
  zoom,
  query,
  changed,
}: EditorProps) {
  const active = v.blocks.find((b: Obj) => b.id === anchor) || v.blocks[0];
  const [image, show] = useState(false),
    [outline, set] = useState(false),
    root = useRef<HTMLDivElement>(null);
  const op = (kind: string, value: any) =>
    apply({ op: kind, value, target: active?.id || "P1" });
  useEffect(() => {
    const el = root.current?.querySelector(".selected");
    el?.scrollIntoView({ block: "nearest" });
  }, [anchor]);
  useEffect(() => {
    if (query)
      root.current
        ?.querySelector(".match")
        ?.scrollIntoView({ block: "nearest" });
  }, [query]);
  const blocks = (v.blocks as Obj[]).slice().sort((a, b) => {
    const weight = (x: Obj) =>
      x.kind === "header" ? -1 : x.kind === "footer" ? 1 : 0;
    return weight(a) - weight(b);
  });
  return (
    <>
      <div className="formatBar">
        <button className="quiet" onClick={() => set(!outline)}>
          {t("Gliederung", "Outline")}
        </button>
        {editable && (
          <>
            <select
              aria-label={t("Formatvorlage", "Style")}
              value={active?.style || "Normal"}
              onChange={(e) => op("style", e.target.value)}
            >
              {[
                "Normal",
                "Title",
                "Heading 1",
                "Heading 2",
                "Heading 3",
                "List Bullet",
                "List Number",
                "Quote",
              ].map((s, i) => (
                <option value={s} key={s}>
                  {t(
                    [
                      "Normal",
                      "Titel",
                      "Überschrift 1",
                      "Überschrift 2",
                      "Überschrift 3",
                      "Aufzählung",
                      "Nummeriert",
                      "Zitat",
                    ][i],
                    s,
                  )}
                </option>
              ))}
            </select>
            <Icon
              label={t("Fett", "Bold")}
              onClick={() => op("bold", !active?.bold)}
            >
              <Bold />
            </Icon>
            <Icon
              label={t("Absatz hinzufügen", "Add paragraph")}
              onClick={() => op("append", "")}
            >
              <Plus />
            </Icon>
            <Drop
              items={[
                {
                  label: t("Tabelle", "Table"),
                  icon: Table2,
                  click: () => op("table", [3, 3]),
                },
                {
                  label: t("Seitenumbruch", "Page break"),
                  icon: FileText,
                  click: () => op("pageBreak", ""),
                },
                {
                  label: t("Bild einfügen", "Insert image"),
                  icon: ImagePlus,
                  click: () => show(true),
                },
                {
                  label: "Link",
                  icon: Link,
                  click: () => {
                    const x = prompt("URL");
                    if (x) op("link", x);
                  },
                },
                {
                  label: t("Kommentar", "Comment"),
                  icon: MessageSquare,
                  click: () => {
                    const x = prompt(t("Kommentar", "Comment"));
                    if (x) op("comment", x);
                  },
                },
              ]}
            />
          </>
        )}
      </div>
      {outline && (
        <div className="formatBar">
          {blocks
            .filter((x) => /Heading|Title/.test(x.style))
            .map((x) => (
              <button key={x.id} onClick={() => select(x.id)}>
                {x.text.slice(0, 40)}
              </button>
            ))}
        </div>
      )}
      <div className="paperScroll scroll" ref={root}>
        <div className="wordPage" style={{ fontSize: zoom * 16 }}>
          {blocks.map((b: Obj) => (
            <div
              key={b.id}
              className={
                "paragraph " +
                b.kind +
                (active === b ? " selected" : "") +
                (changed.has(b.id) ? " changed" : "") +
                (query && b.text.toLowerCase().includes(query.toLowerCase())
                  ? " match"
                  : "")
              }
              tabIndex={active === b && editable ? undefined : 0}
              role={active === b && editable ? "group" : "button"}
              onClick={() => select(b.id)}
              onKeyDown={(e) => {
                if (
                  ["Enter", " "].includes(e.key) &&
                  e.target === e.currentTarget
                ) {
                  e.preventDefault();
                  select(b.id);
                  const el = e.currentTarget;
                  requestAnimationFrame(() =>
                    el.querySelector("textarea")?.focus(),
                  );
                }
              }}
            >
              <small>{b.id}</small>
              {active === b && editable ? (
                <Write
                  label={b.id}
                  value={b.text}
                  commit={(v) => op("set", v)}
                />
              ) : (
                <p
                  className={b.style.replaceAll(" ", "")}
                  style={{ fontWeight: b.bold ? 650 : undefined }}
                >
                  {b.text || "\u00a0"}
                </p>
              )}
              {b.images.map((src: string, i: number) => (
                <img
                  key={i}
                  src={src}
                  alt={t("Eingebettetes Bild", "Embedded image")}
                />
              ))}
            </div>
          ))}
          {v.comments.map((x: Obj) => (
            <p key={x.id} className="callout">
              {x.author} · {x.text}
            </p>
          ))}
        </div>
      </div>
      {image && (
        <PickImage close={() => show(false)} set={(s) => op("image", s)} />
      )}
    </>
  );
}
function SlideChart({ shape }: { shape: Obj }) {
  const series = shape.chart[0];
  const values: number[] = series?.values ?? [];
  const labels: string[] = shape.bars?.labels ?? [];
  if (
    !labels.length ||
    labels.length !== values.length ||
    !values.every(Number.isFinite)
  )
    return (
      <span>
        {shape.chart
          .map((c: Obj) => c.name + " · " + c.values.join(", "))
          .join("\n")}
      </span>
    );
  const min = Math.min(0, ...values);
  const span = Math.max(0, ...values) - min || 1;
  const zero = (-min / span) * 100;
  const format = new Intl.NumberFormat(t("de-DE", "en-US"), {
    style: shape.bars.percent ? "percent" : "decimal",
    maximumFractionDigits: 3,
  });
  return (
    <span
      className="slideChart"
      style={{ fontSize: Math.min(2.1, 23 / labels.length) + "cqw" }}
    >
      {values.map((value, i) => (
        <span className="slideChartRow" key={i}>
          <span className="ellipsis" title={labels[i]}>
            {labels[i]}
          </span>
          <span className="slideChartTrack">
            <span
              style={{
                left: zero + (Math.min(0, value) / span) * 100 + "%",
                width: (Math.abs(value) / span) * 100 + "%",
              }}
            />
          </span>
          <strong>{format.format(value)}</strong>
        </span>
      ))}
    </span>
  );
}

export function Slides({
  v,
  anchor,
  select,
  apply,
  editable,
  zoom,
  query,
  changed,
}: EditorProps) {
  const [image, show] = useState(""),
    [present, play] = useState(false);
  const slides = v.slides as Obj[],
    slide = slides.find((s) => anchor.split(".")[0] === s.id) || slides[0];
  const current = slides.indexOf(slide),
    active = slide.shapes.find((x: Obj) => x.id === anchor);
  const go = (i: number) => {
    if (slides[i]) select(slides[i].shapes[0]?.id || slides[i].id + ".notes");
  };
  const op = (kind: string, value: any, target = active?.id || slide.id) =>
    apply({ op: kind, value, target });
  useEffect(() => {
    if (query) {
      const i = slides.findIndex((s) =>
        s.shapes.some((x: Obj) =>
          x.text.toLowerCase().includes(query.toLowerCase()),
        ),
      );
      if (i !== -1) go(i);
    }
  }, [query]);
  const canvas = (
    <div
      className="slideCanvas"
      style={{
        aspectRatio: v.width + "/" + v.height,
        width: (present ? 100 : zoom * 100) + "%",
      }}
    >
      {slide.shapes.map((o: Obj) => (
        <button
          type="button"
          disabled={present}
          aria-label={o.bars ? undefined : o.text || o.name}
          title={o.name}
          key={o.id}
          className={
            "slideObject " +
            (active === o ? "selected " : "") +
            (changed.has(o.id) ? "changed" : "")
          }
          style={{
            left: (o.x / v.width) * 100 + "%",
            top: (o.y / v.height) * 100 + "%",
            width: (o.w / v.width) * 100 + "%",
            height: (o.h / v.height) * 100 + "%",
            fontSize: (((o.font || 18) * 12700) / v.width) * 100 + "cqw",
            fontWeight: o.bold || o.title ? 650 : 400,
          }}
          onClick={() => select(o.id)}
        >
          {o.image ? (
            <img src={o.image} alt={o.name} />
          ) : o.table ? (
            <table>
              <tbody>
                {o.table.map((row: string[], i: number) => (
                  <tr key={i}>
                    {row.map((x, j) => (
                      <td key={j}>{x}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : o.chart ? (
            <SlideChart shape={o} />
          ) : (
            o.text || (!present ? o.name : "")
          )}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <div className="formatBar">
        <Icon label={t("Präsentieren", "Present")} onClick={() => play(true)}>
          <Presentation />
        </Icon>
        <Icon
          label={t("Vorige Folie", "Previous slide")}
          disabled={!current}
          onClick={() => go(current - 1)}
        >
          <ChevronLeft />
        </Icon>
        <span>
          {current + 1} / {slides.length}
        </span>
        <Icon
          label={t("Nächste Folie", "Next slide")}
          disabled={current === slides.length - 1}
          onClick={() => go(current + 1)}
        >
          <ChevronRight />
        </Icon>
        {editable && (
          <>
            <Icon
              label={t("Neue Folie", "New slide")}
              onClick={() => op("addSlide", t("Titel", "Title"))}
            >
              <Plus />
            </Icon>
            <Icon
              label={t("Nach vorne", "Move up")}
              disabled={!current}
              onClick={() => op("moveSlide", current - 1)}
            >
              <ArrowUp />
            </Icon>
            <Icon
              label={t("Nach hinten", "Move down")}
              disabled={current === slides.length - 1}
              onClick={() => op("moveSlide", current + 1)}
            >
              <ArrowDown />
            </Icon>
            <Drop
              items={[
                {
                  label: t("Folie duplizieren", "Duplicate slide"),
                  icon: Copy,
                  click: () => op("duplicate", true),
                },
                {
                  label: t("Textfeld einfügen", "Add text box"),
                  click: () => op("addText", "Text"),
                },
                {
                  label: t("Bild einfügen", "Insert image"),
                  click: () => show("addPicture"),
                },
                !!active?.image && {
                  label: t("Bild ersetzen", "Replace image"),
                  click: () => show("picture"),
                },
                !!active?.editable && {
                  label: t("Schriftgröße", "Font size"),
                  click: () => {
                    const sz = prompt(
                      t("Punkte", "Points"),
                      String(active.font),
                    );
                    if (sz) op("font", Number(sz));
                  },
                },
              ]}
            />
          </>
        )}
      </div>
      <div className="slidesLayout">
        <div className="slideStrip scroll">
          {slides.map((s, i) => (
            <button
              className={s === slide ? "current" : ""}
              key={s.id}
              onClick={() => go(i)}
              aria-pressed={s === slide}
            >
              <span>{i + 1}</span>
              <b>{s.shapes[0]?.text.slice(0, 40) || s.layout}</b>
            </button>
          ))}
        </div>
        <div className="slideDetail scroll">
          <div className="slideStage">{!present && canvas}</div>
          <div className="stack tight pad">
            {active && (
              <>
                <span className="caption">
                  {active.name} · {slide.layout}
                </span>
                {active.editable && (
                  <Write
                    value={active.text}
                    commit={(x) => op("set", x)}
                    label={active.name}
                    disabled={!editable}
                  />
                )}
                {editable && (
                  <div className="row wrap">
                    <small>{t("Position", "Position")}</small>
                    {[
                      [-1, 0],
                      [1, 0],
                      [0, -1],
                      [0, 1],
                    ].map(([x, y], i) => (
                      <Icon
                        key={i}
                        label={["←", "→", "↑", "↓"][i]}
                        onClick={() =>
                          op("position", {
                            left: Math.max(0, active.x + x * 100000),
                            top: Math.max(0, active.y + y * 100000),
                          })
                        }
                      >
                        {["←", "→", "↑", "↓"][i]}
                      </Icon>
                    ))}
                  </div>
                )}
              </>
            )}
            <Field label={t("Notizen", "Notes")}>
              <Write
                label={t("Notizen", "Notes")}
                value={slide.notes}
                commit={(x) => op("set", x, slide.id + ".notes")}
                disabled={!editable}
              />
            </Field>
          </div>
        </div>
      </div>
      {present && (
        <Modal
          title={current + 1 + " / " + slides.length}
          close={() => play(false)}
          size="wide"
        >
          <div className="slideStage">{canvas}</div>
          <div className="row end">
            <button onClick={() => go(current - 1)} disabled={current === 0}>
              ←
            </button>
            <button
              onClick={() => go(current + 1)}
              disabled={current === slides.length - 1}
            >
              →
            </button>
          </div>
        </Modal>
      )}
      {image && <PickImage close={() => show("")} set={(s) => op(image, s)} />}
    </>
  );
}
export function TextEditor({
  v,
  editable,
  zoom,
  apply,
  anchor,
  select,
  query,
  changed,
}: EditorProps) {
  const h = useHub();
  const ext = h.doc?.name.split(".").at(-1)?.toLowerCase();
  const [preview, set] = useState(false);
  return (
    <>
      <div className="formatBar">
        <button onClick={() => set(!preview)}>
          {preview
            ? t("Editor", "Editor")
            : ext === "html"
              ? t("HTML-Vorschau", "HTML preview")
              : t("Markdown-Vorschau", "Preview Markdown")}
        </button>
        {h.can("code") && ["js", "py", "html"].includes(ext || "") && (
          <button onClick={() => h.open("code", { src: v.text, lang: ext })}>
            {t("Code-Arbeitsbereich", "Code workspace")}
          </button>
        )}
      </div>
      <div className="textEditor scroll" style={{ fontSize: zoom * 15 + "px" }}>
        {preview ? (
          ext === "html" ? (
            <StaticHtml source={v.text} />
          ) : (
            <Rich text={v.text} />
          )
        ) : (
          <textarea
            spellCheck={false}
            key={v.text}
            defaultValue={v.text}
            readOnly={!editable}
            aria-label={t("Text bearbeiten", "Edit text")}
            onSelect={(e) =>
              select(
                "L" +
                  e.currentTarget.value
                    .slice(0, e.currentTarget.selectionStart)
                    .split("\n").length,
              )
            }
            onBlur={(e) => {
              if (e.currentTarget.value !== v.text)
                apply({ target: "text", value: e.currentTarget.value });
            }}
          />
        )}
      </div>
    </>
  );
}
export function PDF({
  file,
  ocrAllowed = false,
  anchor,
  select,
  editable,
  apply,
  v,
  zoom,
  query,
  ext,
}: EditorProps & { file: Ref; ocrAllowed?: boolean }) {
  const pages = v.pages || [],
    requested = /^PDF[1-9]\d{0,3}$/.test(anchor) ? Number(anchor.slice(3)) : 1,
    i = pages.length && requested > pages.length ? 1 : requested;
  const [rect, mark] = useState<number[]>(),
    [retry, again] = useState(0),
    [result, setResult] = useState<{
      key: string;
      src?: string;
      error?: string;
      status?: number;
    }>();
  const key = "files/" + file.id + "/preview?rev=" + file.rev + "&page=" + i;
  useEffect(() => {
    const request = new AbortController();
    let src = "";
    setResult(undefined);
    void call<Blob>(key, "GET", undefined, request.signal, true)
      .then((blob) => {
        if (request.signal.aborted) return;
        src = URL.createObjectURL(blob);
        setResult({ key, src });
      })
      .catch((e) => {
        if (!request.signal.aborted)
          setResult({ key, error: e.message, status: e.status });
      });
    return () => {
      request.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [key, retry]);
  const start = useRef<number[] | undefined>(undefined);
  const h = useHub();
  useEffect(() => {
    if (query && pages.length) {
      const p = pages.find((p: Obj) =>
        p.text.toLowerCase().includes(query.toLowerCase()),
      );
      if (p) move(p.page);
    }
  }, [query]);
  function move(n: number) {
    mark(undefined);
    select("PDF" + n);
  }
  return (
    <PdfPages
      file={file}
      index={i}
      move={move}
      pages={pages}
      ocrAllowed={ocrAllowed}
      tools={
        <>
          {ext === "pdf" && h.catalog.services.ocr && (
            <button
              onClick={() =>
                h.open("helper", {
                  body: {
                    kind: "ocr",
                    source: file.id,
                    rev: file.rev,
                    page: i,
                    local: h.local,
                  },
                })
              }
            >
              {t("OCR mit Modell", "OCR with model")}
            </button>
          )}
          {editable && ext === "pdf" && (
            <>
              <Icon
                label={t("Drehen", "Rotate")}
                onClick={() =>
                  apply({ target: "PDF" + i, op: "rotate", value: 90 })
                }
              >
                <RotateCw />
              </Icon>
              <Icon
                label={t("Markieren", "Highlight")}
                disabled={!rect}
                onClick={() =>
                  apply({ target: "PDF" + i, op: "highlight", value: "", rect })
                }
              >
                <Highlighter />
              </Icon>
              <Icon
                label={t("Kommentieren", "Comment")}
                disabled={!rect}
                onClick={() => {
                  const s = prompt(t("Kommentar", "Comment"));
                  if (s)
                    apply({ target: "PDF" + i, op: "note", value: s, rect });
                }}
              >
                <MessageSquare />
              </Icon>
            </>
          )}
        </>
      }
    >
      {result?.key !== key ? (
        <OfficeStatus
          ext={ext}
          text={
            ext === "pdf"
              ? t("Seite wird geladen …", "Loading page…")
              : t(
                  "LibreOffice erstellt die Druckansicht …",
                  "LibreOffice is preparing print view…",
                )
          }
        />
      ) : result.error ? (
        <div className="officePreviewError">
          <strong role="alert">
            {result.status === 503 && ext !== "pdf"
              ? t(
                  "LibreOffice ist nicht erreichbar.",
                  "LibreOffice is unavailable.",
                )
              : result.error}
          </strong>
          {result.status === 503 && ext !== "pdf" && (
            <p>
              {t(
                "Die normale Ansicht und die Originaldatei bleiben verfügbar. Auf Unraid den Container chatbob-office und das gemeinsame Volume /bridge prüfen.",
                "You can still use the standard view and original file. On Unraid check chatbob-office and the shared /bridge volume.",
              )}
            </p>
          )}
          {i > 1 && (
            <button onClick={() => move(i - 1)}>
              {t("Zurück zu Seite ", "Back to page ")}
              {i - 1}
            </button>
          )}
          <button onClick={() => again((n) => n + 1)}>
            {t("Erneut versuchen", "Retry")}
          </button>
        </div>
      ) : (
        <div
          className="pdfPage"
          style={{ width: zoom * 100 + "%" }}
          onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            start.current = [
              (e.clientX - r.left) / r.width,
              (e.clientY - r.top) / r.height,
            ];
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!start.current || !e.buttons) return;
            const [x, y] = start.current,
              r = e.currentTarget.getBoundingClientRect(),
              a = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
              b = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
            mark([
              Math.min(x, a),
              Math.min(y, b),
              Math.abs(x - a),
              Math.abs(y - b),
            ]);
          }}
          onPointerUp={() => (start.current = undefined)}
        >
          <img
            draggable={false}
            src={result.src}
            alt={t("Seite ", "Page ") + i}
            onError={() =>
              setResult({
                key,
                error: t(
                  "Vorschau konnte nicht angezeigt werden.",
                  "Preview could not be displayed.",
                ),
              })
            }
          />
          {rect && (
            <div
              className="mark"
              style={{
                left: rect[0] * 100 + "%",
                top: rect[1] * 100 + "%",
                width: rect[2] * 100 + "%",
                height: rect[3] * 100 + "%",
              }}
            />
          )}
        </div>
      )}
    </PdfPages>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  Heading1,
  MessageSquare,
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
  FileOutput,
  Scan,
  MoveLeft,
  MoveRight,
} from "lucide-react";
import { type EditorProps } from "./Grid";
import { useDraftInput } from "./useDraftInput";
import { Write, PickImage } from "./EditorFields";
export { Word } from "./WordSurface";
import { textAnchor } from "./officeSelection";
import { paint } from "./officeAppearance";
import {
  InsertChart,
  InsertTable,
  ObjectSize,
  SlideShow,
  SlidePoints,
  SlideMini,
} from "./SlideTools";
import { Drop, Icon, Field, Find } from "./ui";
import PdfPages from "./PdfPages";
import PdfExtract from "./PdfExtract";
import OfficeStatus from "./OfficeStatus";
import { Rich } from "./Answer";
import { StaticHtml } from "./Code";
import { Calculator } from "./CodeCalculator";
import { useHub } from "./state";
import { call, region, t, type Obj, type Item, type Ref } from "./api";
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
  const format = new Intl.NumberFormat(region, {
    style: shape.bars.percent ? "percent" : "decimal",
    maximumFractionDigits: 3,
  });
  return (
    <span
      className="slideChart"
      style={{ fontSize: Math.min(2.1, 23 / labels.length) + "cqw" }}
    >
      {shape.chartTitle && (
        <strong className="slideChartTitle">{shape.chartTitle}</strong>
      )}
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

function MarkedText({
  text,
  range,
}: {
  text: string;
  range: NonNullable<EditorProps["range"]>;
}) {
  const chars = Array.from(text);
  return (
    <>
      {chars.slice(0, range.start).join("")}
      <mark>{chars.slice(range.start, range.end).join("")}</mark>
      {chars.slice(range.end).join("")}
    </>
  );
}
export function Slides({
  v,
  anchor,
  range,
  select,
  apply,
  activity,
  editable,
  zoom,
  query,
  changed,
}: EditorProps) {
  const [image, show] = useState(""),
    [present, play] = useState(false),
    [insert, inserting] = useState(""),
    [layout, choose] = useState(""),
    [into, hover] = useState(-1);
  const strip = useRef<HTMLDivElement>(null),
    drag = useRef<string | null>(null),
    pending = useRef<{ parent: string; old: Set<string> } | null>(null);
  const slides = v.slides as Obj[],
    slide = slides.find((s) => anchor.split(".")[0] === s.id) || slides[0];
  const current = slides.indexOf(slide),
    active = slide.shapes.find(
      (x: Obj) => x.id === anchor || anchor.startsWith(x.id + "."),
    ),
    cell = /\.r(\d+)c(\d+)$/.exec(anchor),
    layouts: Obj[] = v.layouts?.[slide.master] ?? [];
  const [offset, setOffset] = useState<{ id: string; x: number; y: number }>();
  const moving = useRef<{
    id: string;
    pointer: number;
    sx: number;
    sy: number;
    dx: number;
    dy: number;
  } | null>(null);
  const bounds = (o: Obj, x: number, y: number) => ({
    left: Math.max(0, Math.min(v.width - o.w, Math.round(x))),
    top: Math.max(0, Math.min(v.height - o.h, Math.round(y))),
  });
  useEffect(() => {
    strip.current
      ?.querySelector(".current")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, slide.id]);
  const add = (operation: Obj) => {
    const newSlide = ["addSlide", "duplicate"].includes(operation.op);
    pending.current = {
      parent: newSlide ? "" : slide.id,
      old: new Set(
        (newSlide ? slides : slide.shapes).map((obj: Obj) => obj.id),
      ),
    };
    inserting("");
    apply(operation);
  };
  useEffect(() => {
    const added = pending.current;
    if (!added) return;
    pending.current = null;
    const items: Obj[] = added.parent
      ? (slides.find((s) => s.id === added.parent)?.shapes ?? [])
      : slides;
    const match = items.find((s) => !added.old.has(s.id));
    if (match)
      select(
        added.parent
          ? match.table
            ? match.id + ".r1c1"
            : match.id
          : match.shapes[0]?.id || match.id + ".notes",
      );
  }, [v]);
  const go = (i: number) => {
    if (slides[i]) select(slides[i].shapes[0]?.id || slides[i].id + ".notes");
  };
  const op = (kind: string, value: any, target = active?.id || slide.id) =>
    apply({ op: kind, value, target });
  useEffect(() => {
    if (query) {
      const has = (s: string) => s.toLowerCase().includes(query.toLowerCase());
      for (const s of slides) {
        for (const x of s.shapes) {
          if (has(x.text) || has(x.chartTitle ?? "")) return select(x.id);
          for (let r = 0; r < (x.table?.length ?? 0); r++) {
            const c = x.table[r].findIndex(has);
            if (c >= 0) return select(x.id + ".r" + (r + 1) + "c" + (c + 1));
          }
        }
        if (has(s.notes)) return select(s.id + ".notes");
      }
    }
  }, [query]);
  const canvas = (
    <div
      className="slideCanvas"
      style={{
        ...paint(v.appearance?.[slide.id]),
        aspectRatio: v.width + "/" + v.height,
        maxWidth: present
          ? "calc((100dvh - 5rem) * " + v.width / v.height + ")"
          : undefined,
        width: (present ? 100 : zoom * 100) + "%",
      }}
    >
      {slide.shapes.map((o: Obj) => {
        const style = {
          ...paint(v.appearance?.[o.id]),
          paddingInline:
            o.title && v.appearance?.[o.id]?.fill ? "0.78cqw" : undefined,
          left: ((offset?.id === o.id ? offset!.x : o.x) / v.width) * 100 + "%",
          top: ((offset?.id === o.id ? offset!.y : o.y) / v.height) * 100 + "%",
          width: (o.w / v.width) * 100 + "%",
          height: (o.h / v.height) * 100 + "%",
          fontSize: (((o.font || 18) * 12700) / v.width) * 100 + "cqw",
          fontWeight: o.bold || o.title ? 650 : 400,
        };
        if (o.table)
          return (
            <div
              key={o.id}
              style={style}
              className={
                "slideObject slideTable" +
                (active === o && !present ? " selected" : "")
              }
            >
              <table aria-label={o.name}>
                <tbody>
                  {o.table.map((row: string[], i: number) => (
                    <tr
                      key={i}
                      style={paint(v.appearance?.[o.id + ".r" + (i + 1)])}
                    >
                      {row.map((x, j) => {
                        const id = o.id + ".r" + (i + 1) + "c" + (j + 1);
                        return (
                          <td
                            key={id}
                            className={changed.has(id) ? "changed" : ""}
                          >
                            {present || o.spanned?.includes(id) ? (
                              x
                            ) : (
                              <button
                                type="button"
                                aria-pressed={id === anchor}
                                aria-label={
                                  t("Zeile", "Row") +
                                  " " +
                                  (i + 1) +
                                  ", " +
                                  t("Spalte", "Column") +
                                  " " +
                                  (j + 1) +
                                  ": " +
                                  x
                                }
                                onClick={() => select(id)}
                              >
                                {x}
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        return (
          <button
            type="button"
            disabled={present}
            aria-label={o.bars ? undefined : o.text || o.name}
            title={o.name}
            key={o.id}
            className={
              "slideObject " +
              (active === o && !present ? "selected " : "") +
              (offset?.id === o.id ? "moving " : "") +
              (changed.has(o.id) ? "changed" : "")
            }
            style={style}
            onPointerDown={(e) => {
              if (
                !editable ||
                present ||
                !e.isPrimary ||
                e.button !== 0 ||
                e.pointerType === "touch" ||
                o.w > v.width ||
                o.h > v.height
              )
                return;
              const parent = e.currentTarget.parentElement!;
              moving.current = {
                id: o.id,
                pointer: e.pointerId,
                sx: e.clientX,
                sy: e.clientY,
                dx: v.width / parent.clientWidth,
                dy: v.height / parent.clientHeight,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const m = moving.current;
              if (!m || m.id !== o.id || m.pointer !== e.pointerId) return;
              if (!offset && Math.hypot(e.clientX - m.sx, e.clientY - m.sy) < 4)
                return;
              const { left, top } = bounds(
                o,
                o.x + (e.clientX - m.sx) * m.dx,
                o.y + (e.clientY - m.sy) * m.dy,
              );
              setOffset({ id: o.id, x: left, y: top });
            }}
            onPointerUp={(e) => {
              const m = moving.current;
              if (!m || m.id !== o.id || m.pointer !== e.pointerId) return;
              if (
                offset &&
                offset.id === o.id &&
                (offset.x !== o.x || offset.y !== o.y)
              ) {
                select(o.id);
                op("position", { left: offset.x, top: offset.y }, o.id);
              }
              moving.current = null;
              setOffset(undefined);
            }}
            onLostPointerCapture={() => {
              moving.current = null;
              setOffset(undefined);
            }}
            onClick={() => select(o.id)}
          >
            {o.image ? (
              <img draggable={false} src={o.image} alt={o.name} />
            ) : o.chart ? (
              <SlideChart shape={o} />
            ) : (
              o.text || (!present ? o.name : "")
            )}
          </button>
        );
      })}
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
            <select
              className="layoutPreset"
              aria-label={t("Layout für neue Folie", "Layout for new slide")}
              value={layout}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">
                {t("Wie aktuelle Folie", "Like current slide")}
              </option>
              {layouts.map((l) => (
                <option key={l.ref} value={l.ref}>
                  {l.name || t("Layout", "Layout") + " " + (l.index + 1)}
                </option>
              ))}
            </select>
            <Icon
              label={t("Neue Folie", "New slide")}
              onClick={() =>
                add({
                  op: "addSlide",
                  target: slide.id,
                  layout: (
                    layouts.find((l) => l.ref === layout) ??
                    layouts.find((l) => l.ref === slide.layoutRef)
                  )?.index,
                  value: t("Titel", "Title"),
                })
              }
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
                  click: () =>
                    add({ op: "duplicate", target: slide.id, value: true }),
                },
                {
                  label: t("Textfeld einfügen", "Add text box"),
                  click: () =>
                    add({ op: "addText", target: slide.id, value: "Text" }),
                },
                {
                  label: t("Tabelle einfügen", "Insert table"),
                  icon: Table2,
                  click: () => inserting("table"),
                },
                {
                  label: t("Diagramm einfügen", "Insert chart"),
                  click: () => inserting("chart"),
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
        <div className="slideStrip scroll" ref={strip}>
          {slides.map((s, i) => (
            <button
              className={
                (s === slide ? "current " : "") +
                (into === i ? "dropTarget" : "")
              }
              key={s.id}
              onClick={() => go(i)}
              draggable={editable}
              onDragStart={(e) => {
                if (!editable) return;
                drag.current = s.id;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("application/x-chatbob-slide", s.id);
              }}
              onDragOver={(e) => {
                if (!editable || !drag.current) return;
                e.preventDefault();
                e.stopPropagation();
                hover(i);
                e.dataTransfer.dropEffect = "move";
              }}
              onDragEnd={() => {
                drag.current = null;
                hover(-1);
              }}
              onDrop={(e) => {
                const source = drag.current;
                if (!editable || !source) return;
                e.preventDefault();
                e.stopPropagation();
                drag.current = null;
                hover(-1);
                const from = slides.findIndex((s) => s.id === source);
                if (from >= 0 && from !== i) {
                  if (from !== current) go(from);
                  op("moveSlide", i, source);
                }
              }}
              aria-pressed={s === slide}
            >
              <SlideMini slide={s} v={v} />
              <span>
                {i + 1} ·{" "}
                {s.shapes[0]?.text.slice(0, 40) ||
                  s.shapes[0]?.chartTitle ||
                  s.layout}
              </span>
            </button>
          ))}
        </div>
        <div className="slideDetail scroll">
          <div className="slideStage">{!present && canvas}</div>
          <div className="stack tight pad">
            {slide.shapes.length > 1 && (
              <select
                aria-label={t("Folienobjekt", "Slide object")}
                value={active?.id || ""}
                onChange={(e) => select(e.target.value || slide.id + ".notes")}
              >
                <option value="">{t("Notizen", "Notes")}</option>
                {slide.shapes.map((s: Obj) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.chartTitle || s.text
                      ? " · " + (s.chartTitle || s.text).slice(0, 45)
                      : ""}
                  </option>
                ))}
              </select>
            )}
            {active && (
              <>
                <span className="caption">
                  {active.name} · {slide.layout}
                </span>
                {active.bars && (
                  <SlidePoints
                    shape={active}
                    anchor={anchor}
                    editable={editable}
                    activity={activity}
                    apply={apply}
                    changed={changed}
                    select={select}
                  />
                )}
                {active.editable && (
                  <Write
                    key={active.id}
                    value={active.text}
                    mark={select}
                    target={active.id}
                    range={range}
                    apply={apply}
                    activity={activity}
                    label={active.name}
                    disabled={!editable}
                  />
                )}
                {active.table && cell && (
                  <Write
                    key={anchor}
                    target={anchor}
                    value={active.table[+cell[1] - 1]?.[+cell[2] - 1] ?? ""}
                    mark={select}
                    range={range}
                    apply={apply}
                    activity={activity}
                    disabled={!editable}
                    label={
                      t("Zelltext", "Cell text") +
                      " " +
                      cell[1] +
                      ", " +
                      cell[2]
                    }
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
                          op(
                            "position",
                            bounds(
                              active,
                              active.x + x * 100000,
                              active.y + y * 100000,
                            ),
                          )
                        }
                      >
                        {["←", "→", "↑", "↓"][i]}
                      </Icon>
                    ))}
                    {!active.table && (
                      <ObjectSize shape={active} v={v} apply={apply} />
                    )}
                  </div>
                )}
              </>
            )}
            <Field label={t("Notizen", "Notes")}>
              <Write
                key={slide.id + ".notes"}
                label={t("Notizen", "Notes")}
                value={slide.notes}
                mark={select}
                target={slide.id + ".notes"}
                range={range}
                apply={apply}
                activity={activity}
                disabled={!editable}
              />
            </Field>
          </div>
        </div>
      </div>
      {present && (
        <SlideShow
          current={current}
          total={slides.length}
          go={go}
          close={() => play(false)}
        >
          {canvas}
        </SlideShow>
      )}
      {insert === "chart" && (
        <InsertChart slide={slide} close={() => inserting("")} insert={add} />
      )}
      {insert === "table" && (
        <InsertTable slide={slide} close={() => inserting("")} insert={add} />
      )}
      {image && (
        <PickImage
          close={() => show("")}
          set={(s) =>
            image === "addPicture"
              ? add({ op: image, target: slide.id, value: s })
              : op(image, s)
          }
        />
      )}
    </>
  );
}
export function TextEditor({
  v,
  editable,
  zoom,
  apply,
  activity,
  anchor,
  select,
  range,
  codeSource,
}: EditorProps & { codeSource?: Ref & { local: boolean } }) {
  const h = useHub();
  const ext = h.doc?.name.split(".").at(-1)?.toLowerCase();
  const calculator =
    ext === "json" && /"chatbob"\s*:\s*"calculator\.v1"/.test(v.text);
  const [preview, set] = useState(false);
  const source = useRef<HTMLPreElement>(null);
  const line = /^L([1-9]\d*)$/.exec(anchor);
  const content = v.text.replace(/\r\n?/g, "\n");
  const input = useDraftInput(
    content,
    (text) => {
      const endings = v.text.match(/\r\n|\r|\n/g) || [];
      let n = 0;
      return {
        target: "text",
        value: text.replace(/\n/g, () => endings[n++] || endings[0] || "\n"),
      };
    },
    apply,
    activity,
  );
  const number = Number(line?.[1]);
  const lines = !editable && line ? content.split("\n") : [];
  useEffect(() => {
    const text = source.current;
    const container = text?.parentElement;
    const mark = text?.querySelector("mark");
    if (editable || preview || !text || !container || !mark) return;
    // The mono font and the width of a newly opened pane can settle after
    // the first paint. Never pull the reader back after they start navigating.
    const controller = new AbortController();
    const reveal = () => {
      if (!controller.signal.aborted && container.clientHeight)
        mark.scrollIntoView({ block: "center", inline: "nearest" });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(text);
    observer.observe(container);
    const stop = () => {
      controller.abort();
      observer.disconnect();
    };
    for (const event of ["pointerdown", "touchstart", "wheel", "keydown"])
      container.addEventListener(event, stop, {
        passive: true,
        signal: controller.signal,
      });
    reveal();
    void document.fonts.ready.then(reveal);
    return stop;
  }, [anchor, range?.start, range?.end, editable, preview, v.text]);
  return (
    <>
      <div className="formatBar">
        <button onClick={() => set(!preview)}>
          {preview
            ? t("Editor", "Editor")
            : ext === "html"
              ? t("HTML-Vorschau", "HTML preview")
              : calculator
                ? t("Interaktiver Rechner", "Interactive calculator")
                : t("Markdown-Vorschau", "Preview Markdown")}
        </button>
        {h.can("code") &&
          codeSource &&
          ["js", "py", "html", "json"].includes(ext || "") && (
            <button
              onClick={() =>
                h.open("code", { src: v.text, lang: ext, origin: codeSource })
              }
            >
              {t("Code-Arbeitsbereich", "Code workspace")}
            </button>
          )}
      </div>
      <div className="textEditor scroll" style={{ fontSize: zoom * 15 + "px" }}>
        {preview ? (
          ext === "html" ? (
            <StaticHtml source={v.text} />
          ) : calculator ? (
            <Calculator source={v.text} />
          ) : (
            <Rich text={v.text} />
          )
        ) : !editable && lines[number - 1] !== undefined ? (
          <pre
            className="sourceText"
            ref={source}
            tabIndex={0}
            aria-label={t("Textquelle", "Text source")}
          >
            {number > 1 && lines.slice(0, number - 1).join("\n") + "\n"}
            {range ? (
              <MarkedText text={lines[number - 1]} range={range} />
            ) : (
              <mark>{lines[number - 1]}</mark>
            )}
            {number < lines.length && "\n" + lines.slice(number).join("\n")}
          </pre>
        ) : (
          <textarea
            spellCheck={false}
            value={input.text}
            onChange={(e) => input.change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                e.stopPropagation();
                input.cancel();
              }
            }}
            readOnly={!editable}
            aria-label={t("Text bearbeiten", "Edit text")}
            onSelect={(e) => {
              const {
                selectionStart: start,
                selectionEnd: end,
                value,
              } = e.currentTarget;
              if (value !== content) return;
              const prev = value.slice(0, start);
              const key = "L" + prev.split("\n").length;
              const offset = prev.lastIndexOf("\n") + 1;
              const finish = value.indexOf("\n", start);
              const row = value.slice(offset, finish < 0 ? undefined : finish);
              select(textAnchor(key, row, start - offset, end - offset));
            }}
            onBlur={input.blur}
          />
        )}
      </div>
    </>
  );
}
export function PDF({
  file,
  ocrAllowed = false,
  canDownload = false,
  canUse = false,
  ops = [],
  anchor,
  select,
  editable,
  apply,
  v,
  zoom,
  query,
  ext,
}: EditorProps & {
  file: Ref;
  ocrAllowed?: boolean;
  canDownload?: boolean;
  canUse?: boolean;
  ops?: Obj[];
}) {
  const pages = v.pages || [],
    requested = /^PDF[1-9]\d{0,3}$/.test(anchor) ? Number(anchor.slice(3)) : 1,
    i = pages.length && requested > pages.length ? 1 : requested;
  const [rect, mark] = useState<number[]>(),
    [extract, openExtract] = useState(false),
    [area, draw] = useState(
      () => !window.matchMedia("(pointer: coarse)").matches,
    ),
    [retry, again] = useState(0),
    [result, setResult] = useState<{
      key: string;
      src?: string;
      error?: string;
      status?: number;
    }>();
  const path = "files/" + file.id + "/preview?rev=" + file.rev + "&page=" + i;
  const changes = JSON.stringify(ops.filter((op) => op.target === "PDF" + i));
  const key = path + changes;
  const selecting = ext === "pdf" && (editable || (canUse && canDownload));
  const valid = rect && rect[2] > 0.001 && rect[3] > 0.001;
  const start = useRef<number[] | undefined>(undefined);
  useEffect(() => {
    const request = new AbortController();
    let src = "";
    start.current = undefined;
    mark(undefined);
    setResult(undefined);
    const render =
      changes === "[]"
        ? call<Blob>(path, "GET", undefined, request.signal, true)
        : call<Blob>(
            "files/" + file.id + "/pdf/page",
            "POST",
            { base: file.rev, changes: JSON.parse(changes), page: i },
            request.signal,
            true,
          );
    void render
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
  const h = useHub();
  useEffect(() => {
    if (query.trim() && pages.length) {
      const p = pages.find((p: Obj) =>
        p.text.toLowerCase().includes(query.trim().toLowerCase()),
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
      query={query}
      pages={pages}
      ocrAllowed={ocrAllowed}
      tools={
        <>
          {ext === "pdf" && canDownload && (
            <button
              type="button"
              disabled={!!ops.length}
              title={
                ops.length
                  ? t(
                      "Zuerst Änderungen speichern oder verwerfen",
                      "Save or discard changes first",
                    )
                  : undefined
              }
              onClick={() => openExtract(true)}
            >
              <FileOutput />
              {t("Auszug", "Extract")}
            </button>
          )}
          {selecting && (
            <Icon
              label={t("Bereich auswählen", "Select area")}
              aria-pressed={area}
              onClick={() => {
                draw(!area);
                mark(undefined);
              }}
            >
              <Scan />
            </Icon>
          )}
          {ext === "pdf" && canUse && h.catalog.services.ocr && (
            <button
              disabled={!!ops.length}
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
                disabled={!valid}
                onClick={() =>
                  apply({ target: "PDF" + i, op: "highlight", value: "", rect })
                }
              >
                <Highlighter />
              </Icon>
              <Icon
                label={t("Kommentieren", "Comment")}
                disabled={!valid}
                onClick={() => {
                  const s = prompt(t("Kommentar", "Comment"));
                  if (s?.trim())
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
          data-area={area && selecting}
          style={{ width: zoom * 100 + "%" }}
          onPointerDown={(e) => {
            if (!area || !selecting || e.button !== 0 || !e.isPrimary) return;
            mark(undefined);
            const r = e.currentTarget.getBoundingClientRect();
            start.current = [
              (e.clientX - r.left) / r.width,
              (e.clientY - r.top) / r.height,
            ];
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!start.current || !e.buttons || !e.isPrimary) return;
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
          onPointerCancel={() => {
            start.current = undefined;
            mark(undefined);
          }}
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
      {extract && canDownload && !ops.length && (
        <PdfExtract
          file={file}
          pages={pages}
          query={query}
          index={i}
          rect={valid ? rect : undefined}
          canUse={canUse}
          close={() => openExtract(false)}
        />
      )}
    </PdfPages>
  );
}

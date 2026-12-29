import { useEffect, useRef, useState, type ReactNode } from "react";
import { Expand, Shrink, Maximize, Minimize, Plus, X } from "lucide-react";
import { type Obj, region, t } from "./api";
import { Field, Icon, Modal } from "./ui";
import { useDraftInput, type ApplyDraft } from "./useDraftInput";
import type { EditorProps } from "./Grid";
import { officeRgb } from "./officeAppearance";

type PointProps = Pick<
  EditorProps,
  "anchor" | "editable" | "apply" | "activity" | "select" | "changed"
>;
function ChartPoint({
  title,
  value,
  id,
  anchor,
  editable,
  apply,
  activity,
  select,
  changed,
}: PointProps & { title: string; value: number; id: string }) {
  const formatted = String(value).replace(".", t(",", "."));
  const field = useDraftInput(
    formatted,
    (text) => ({ op: "set", target: id, value: text }),
    apply,
    activity,
  );
  return (
    <label
      className={
        anchor === id ? "pointSelected" : changed.has(id) ? "pointChanged" : ""
      }
    >
      <span>{title}</span>
      <input
        inputMode="decimal"
        aria-label={t("Diagrammwert", "Chart value") + " · " + title}
        value={field.text}
        readOnly={!editable}
        onFocus={() => select(id)}
        onChange={(e) => field.change(e.target.value)}
        onBlur={field.blur}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            e.stopPropagation();
            field.cancel();
          }
        }}
      />
    </label>
  );
}
export function SlidePoints({ shape, ...props }: PointProps & { shape: Obj }) {
  const bars = shape.bars;
  if (!bars?.labels?.length) return null;
  const { name, values } = shape.chart[0];
  return (
    <fieldset className="slidePoints">
      <legend>
        {shape.chartTitle || name || t("Diagrammdaten", "Chart data")}
        {bars.percent
          ? " · " + t("1 entspricht 100 %", "1 represents 100%")
          : ""}
      </legend>
      {bars.labels.map((label: string, i: number) => {
        const id = shape.id + ".v" + (i + 1);
        return shape.editablePoints ? (
          <ChartPoint
            key={id}
            id={id}
            value={values[i]}
            title={label}
            {...props}
          />
        ) : (
          <div key={id}>
            <span>{label}</span>
            <b>{values[i]?.toLocaleString(region) ?? "–"}</b>
          </div>
        );
      })}
    </fieldset>
  );
}

export function SlideMini({ slide, v }: { slide: Obj; v: Obj }) {
  const u = 120 / v.width,
    h = (120 * v.height) / v.width;
  return (
    <svg className="slideMini" aria-hidden="true" viewBox={"0 0 120 " + h}>
      <rect
        width={120}
        height={h}
        fill={officeRgb(v.appearance?.[slide.id]?.fill) ?? "#fff"}
      />
      {slide.shapes.slice(0, 40).map((obj: Obj) => {
        const w = obj.w * u,
          height = obj.h * u;
        const values: number[] = obj.chart?.[0]?.values?.slice(0, 12) ?? [];
        const max = Math.max(1, ...values.map((v) => Math.abs(v || 0)));
        const size = (obj.font || 18) * 12700 * u;
        const colors = v.appearance?.[obj.id];
        return (
          <svg
            key={obj.id}
            x={obj.x * u}
            y={obj.y * u}
            width={w}
            height={height}
            overflow="hidden"
          >
            {officeRgb(colors?.fill) && (
              <rect width={w} height={height} fill={officeRgb(colors.fill)} />
            )}
            {obj.image ? (
              <image href={obj.image} width={w} height={height} />
            ) : obj.table ? (
              <>
                <rect width={w} height={height} fill="#e1ecf3" />
                {obj.table.slice(0, 8).map((_: unknown, i: number) => (
                  <rect
                    key={i}
                    width={w}
                    y={(i * height) / obj.table.length}
                    height={(height / obj.table.length) * 0.8}
                    fill={
                      officeRgb(
                        v.appearance?.[obj.id + ".r" + (i + 1)]?.fill,
                      ) ?? (i ? "#b4d2e0" : "#28465c")
                    }
                  />
                ))}
              </>
            ) : values.length ? (
              values.map((n, i) => (
                <rect
                  key={i}
                  width={(Math.abs(n || 0) * w) / max}
                  height={(height / values.length) * 0.58}
                  y={((i + 0.16) * height) / values.length}
                  fill="#106a65"
                />
              ))
            ) : (
              obj.text
                ?.slice(0, 450)
                .split("\n")
                .slice(0, 10)
                .map((text: string, n: number) => (
                  <text
                    key={n}
                    x="1"
                    y={size * (1 + n * 1.25)}
                    fill={officeRgb(colors?.ink) ?? "#22364a"}
                    fontSize={size}
                    fontWeight={obj.title || obj.bold ? 700 : 400}
                  >
                    {text}
                  </text>
                ))
            )}
          </svg>
        );
      })}
    </svg>
  );
}

type Insertion = { close: () => void; insert: (op: Obj) => void; slide: Obj };

export function InsertChart({ close, insert, slide }: Insertion) {
  const [title, name] = useState("");
  const [rows, change] = useState([
    ["", ""],
    ["", ""],
  ]);
  const numbers = rows.map(([, s]) => {
    const v = s.trim();
    if (!/^[+-]?(?:\d+(?:[,.]\d+)?|[,.]\d+)$/.test(v)) return NaN;
    return Number(v.replace(",", "."));
  });
  const invalid = (s: string) =>
    /[\x00-\x1f]|^(?:=|\{=|[a-z][a-z0-9+.-]*:)/i.test(s.trim());
  const error =
    invalid(title) || rows.some(([s]) => invalid(s))
      ? t(
          "Verwende kurze Namen ohne Links oder Formeln.",
          "Use short names without links or formulas.",
        )
      : rows.some(([, s], i) => s.trim() && !(Math.abs(numbers[i]) < 1e15))
        ? t(
            "Zahlen ohne Tausendertrennzeichen eingeben, zum Beispiel 12,5.",
            "Use plain numbers such as 12.5.",
          )
        : "";
  const ready =
    !!title.trim() &&
    !error &&
    rows.every(([s], i) => s.trim() && Number.isFinite(numbers[i]));
  return (
    <Modal
      title={t("Balkendiagramm einfügen", "Insert bar chart")}
      close={close}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready)
            insert({
              op: "chart",
              target: slide.id,
              value: {
                title: title.trim(),
                names: rows.map(([s]) => s.trim()),
                values: numbers,
              },
            });
        }}
      >
        <Field label={t("Diagrammtitel", "Chart title")}>
          <input
            maxLength={80}
            value={title}
            onChange={(e) => name(e.target.value)}
            required
          />
        </Field>
        <div className="slideChartInput">
          <small>{t("Bezeichnung", "Category")}</small>
          <small>{t("Wert", "Value")}</small>
          <span />
          {rows.map((row, i) => (
            <div className="slideChartLine" key={i}>
              {row.map((v, j) => (
                <input
                  key={j}
                  required
                  aria-label={
                    (j ? t("Wert", "Value") : t("Bezeichnung", "Category")) +
                    " " +
                    (i + 1)
                  }
                  value={v}
                  inputMode={j ? "decimal" : "text"}
                  maxLength={j ? 25 : 80}
                  onChange={(e) =>
                    change(
                      rows.map((r, y) =>
                        i !== y
                          ? r
                          : r.map((s, x) => (j !== x ? s : e.target.value)),
                      ),
                    )
                  }
                />
              ))}
              <Icon
                label={t("Zeile entfernen", "Remove row") + " " + (i + 1)}
                disabled={rows.length < 2}
                onClick={() => change(rows.filter((_, n) => n !== i))}
              >
                <X />
              </Icon>
            </div>
          ))}
        </div>
        {rows.length < 12 && (
          <button type="button" onClick={() => change([...rows, ["", ""]])}>
            <Plus />
            {t("Zeile hinzufügen", "Add row")}
          </button>
        )}
        {error && <span role="alert">{error}</span>}
        <div className="row end">
          <button type="button" onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="primary" type="submit" disabled={!ready}>
            {t("Diagramm einfügen", "Insert chart")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function InsertTable({ close, insert, slide }: Insertion) {
  const [data, set] = useState("");
  const rows = data
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.split(data.includes("\t") ? "\t" : ";"));
  const ready =
    !!data.trim() &&
    rows.length <= 24 &&
    rows[0].length <= 12 &&
    rows.every(
      (row) =>
        row.length === rows[0].length && row.every((s) => s.length <= 2000),
    );
  return (
    <Modal title={t("Tabelle einfügen", "Insert table")} close={close}>
      <Field
        label={t(
          "Zeilen aus Excel oder mit Semikolon getrennte Spalten",
          "Rows from Excel or semicolon-separated columns",
        )}
      >
        <textarea
          rows={7}
          maxLength={60000}
          placeholder={t(
            "Posten;Preis\nServer;1200\nSpeicher;150",
            "Item;Price\nServer;1200\nStorage;150",
          )}
          value={data}
          onChange={(e) => set(e.target.value)}
        />
      </Field>
      <span className="caption">
        {ready
          ? rows.length + " × " + rows[0].length
          : t(
              "Gleich viele Spalten pro Zeile, maximal 24 × 12.",
              "Use the same number of columns per row, maximum 24 × 12.",
            )}
      </span>
      <div className="row end">
        <button type="button" onClick={close}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button
          className="primary"
          type="button"
          disabled={!ready}
          onClick={() =>
            insert({ op: "addTable", target: slide.id, value: rows })
          }
        >
          {t("Einfügen", "Insert")}
        </button>
      </div>
    </Modal>
  );
}

export function ObjectSize({
  shape,
  v,
  apply,
}: {
  shape: Obj;
  v: Obj;
  apply: ApplyDraft;
}) {
  const change = (f: number) => {
    const k = Math.min(
      f,
      (v.width - shape.x) / shape.w,
      (v.height - shape.y) / shape.h,
    );
    if (!Number.isFinite(k) || k <= 0) return;
    const width = Math.round(shape.w * k),
      height = Math.round(shape.h * k);
    if (width < 1 || height < 1 || (width === shape.w && height === shape.h))
      return;
    apply({ op: "position", target: shape.id, value: { width, height } });
  };
  return (
    <>
      <Icon
        label={t("Objekt verkleinern", "Shrink object")}
        onClick={() => change(0.9)}
        disabled={shape.w < 100000 || shape.h < 100000}
      >
        <Shrink />
      </Icon>
      <Icon
        label={t("Objekt vergrößern", "Enlarge object")}
        onClick={() => change(1.1)}
        disabled={shape.w + shape.x >= v.width || shape.h + shape.y >= v.height}
      >
        <Expand />
      </Icon>
    </>
  );
}

export function SlideShow({
  children,
  current,
  total,
  go,
  close,
}: {
  children: ReactNode;
  current: number;
  total: number;
  go: (n: number) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false),
    [error, setError] = useState(false);
  const status = current + 1 + " / " + total;
  useEffect(() => {
    const update = () =>
      setFull(!!ref.current && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", update);
    const keys = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.defaultPrevented
      )
        return;
      const dest: Record<string, number> = {
        ArrowLeft: current - 1,
        PageUp: current - 1,
        ArrowRight: current + 1,
        PageDown: current + 1,
        Home: 0,
        End: total - 1,
      };
      if (typeof dest[event.key] === "number") {
        event.preventDefault();
        go(dest[event.key]);
      }
    };
    window.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      window.removeEventListener("keydown", keys);
    };
  }, [current, go, total]);
  return (
    <Modal title={status} close={close} size="wide">
      <div className="slideShow" ref={ref}>
        <div className="slideStage">{children}</div>
        <div className="row end">
          <span aria-live="polite" className={full ? "" : "sr-only"}>
            {status}
          </span>
          {error && (
            <small role="alert">
              {t("Vollbild hier nicht verfügbar", "Full screen unavailable")}
            </small>
          )}
          {document.fullscreenEnabled && (
            <Icon
              label={
                full
                  ? t("Vollbild beenden", "Exit full screen")
                  : t("Vollbild", "Full screen")
              }
              onClick={async () => {
                try {
                  if (full) await document.exitFullscreen();
                  else await ref.current?.requestFullscreen();
                  setError(false);
                } catch {
                  setError(true);
                }
              }}
            >
              {full ? <Minimize /> : <Maximize />}
            </Icon>
          )}
          <button
            type="button"
            aria-label={t("Vorige Folie", "Previous slide")}
            onClick={() => go(current - 1)}
            disabled={current === 0}
          >
            ←
          </button>
          <button
            type="button"
            aria-label={t("Nächste Folie", "Next slide")}
            onClick={() => go(current + 1)}
            disabled={current === total - 1}
          >
            →
          </button>
        </div>
      </div>
    </Modal>
  );
}

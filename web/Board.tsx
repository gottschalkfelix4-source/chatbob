import {
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as Pointer,
} from "react";
import {
  ArrowUpRight,
  BringToFront,
  Check,
  Circle,
  Copy,
  Download,
  Eraser,
  Hand,
  Minus,
  MousePointer2,
  PenLine,
  RedoDot,
  Square,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import { Drop, Icon } from "./ui";
import { t, type Obj } from "./api";
import type { CanvasProps } from "./CanvasWorkspace";
import { BoardMark, exportBoard, LabelDialog } from "./BoardArt";
import {
  bounds,
  clamp,
  H,
  maxPoints,
  maxShapes,
  maxStroke,
  nextId,
  point,
  preview,
  resize,
  round,
  translate,
  W,
  type Point,
  type Shape,
  type TextMark,
  type Tool,
} from "./boardGeometry";

const tools: [Tool, LucideIcon, string, string][] = [
  ["pick", MousePointer2, "Auswählen", "Select"],
  ["pen", PenLine, "Freihand", "Pen"],
  ["line", Minus, "Linie", "Line"],
  ["arrow", ArrowUpRight, "Pfeil", "Arrow"],
  ["rect", Square, "Rechteck", "Rectangle"],
  ["ellipse", Circle, "Ellipse", "Ellipse"],
  ["text", Type, "Text", "Text"],
  ["erase", Eraser, "Radierer", "Eraser"],
  ["pan", Hand, "Ansicht verschieben", "Pan"],
];
const palette: [string, string, string][] = [
  ["#17314f", "Tinte", "Ink"],
  ["#245fce", "Blau", "Blue"],
  ["#00826f", "Grün", "Green"],
  ["#c34425", "Orange", "Orange"],
  ["#a63571", "Beere", "Berry"],
];

interface Gesture {
  at: Point;
  client: Point;
  mode: "move" | "resize" | "create" | "pan";
  first?: Shape;
  next?: Shape;
  camera: Point;
}
function separation(points: Map<number, Point>) {
  const [a, b] = [...points.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
const styleFor = (tool: Tool) =>
  tool === "pick"
    ? "default"
    : tool === "pan"
      ? "grab"
      : tool === "text"
        ? "text"
        : "crosshair";

export default function Board({
  file,
  editable,
  canDownload,
  original,
  ops,
  anchor,
  select,
  apply,
  zoom,
  setZoom,
  query,
}: CanvasProps) {
  const shapes = useMemo(
    () => preview(original.board.shapes, ops),
    [original, ops],
  );
  const active = shapes.find((s) => s.id === anchor);
  const [tool, setTool] = useState<Tool>(
    editable && !shapes.length ? "pen" : "pick",
  );
  const [color, ink] = useState(palette[1][0]),
    [width, line] = useState(5),
    [fill, paint] = useState(false);
  const [working, sketch] = useState<Shape>(),
    [text, write] = useState<Shape & TextMark>();
  const [offset, pan] = useState<Point>([0, 0]),
    [message, notify] = useState("");
  const gesture = useRef<Gesture | null>(null),
    contacts = useRef(new Map<number, Point>()),
    pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const pattern = useId(),
    cut = useId();
  const shown = working && active?.id === working.id ? working : active;
  const [x, y, a, b] = shown ? bounds(shown) : [0, 0, 0, 0];
  const moveEnd =
    shown && (shown.kind === "arrow" || shown.kind === "line")
      ? [shown.x2, shown.y2]
      : [a, b];
  const vw = W / zoom,
    vh = H / zoom;
  const ox =
    (W - vw) / 2 +
    clamp(offset[0], Math.min(0, (vw - W) / 2), Math.max(0, (W - vw) / 2));
  const oy =
    (H - vh) / 2 +
    clamp(offset[1], Math.min(0, (vh - H) / 2), Math.max(0, (H - vh) / 2));
  const patternSize = 30;
  const drawing = editable && tool !== "pan" && tool !== "pick";
  const used = shapes.reduce(
    (sum, s) => sum + (s.kind === "pen" ? s.points.length : 0),
    0,
  );
  const isArea = active?.kind === "rect" || active?.kind === "ellipse";
  const currentColor = active?.color || color;
  const currentWidth = active && active.kind !== "text" ? active.width : width;
  const search = query.trim().toLowerCase();
  const hits = search
    ? shapes.filter(
        (s) => s.kind === "text" && s.text.toLowerCase().includes(search),
      )
    : [];
  const zoomBy = (n: number) => setZoom(clamp(n, 0.6, 2.4));
  function choose(mode: Tool) {
    setTool(mode);
    select("BOARD");
    notify("");
    sketch(undefined);
    gesture.current = null;
  }
  function mark(s?: Shape) {
    select(s?.id || "BOARD");
    if (s) {
      ink(s.color);
      if (s.kind !== "text") line(s.width);
      if (s.kind === "rect" || s.kind === "ellipse") paint(!!s.fill);
    }
  }
  function addOp(op: Obj) {
    if (!editable) return false;
    if (ops.length >= 250 || JSON.stringify([...ops, op]).length > 930000) {
      notify(
        t(
          "Bitte erst eine Version speichern.",
          "Save a version before continuing.",
        ),
      );
      return false;
    }
    notify("");
    apply(op);
    return true;
  }
  function draw(s: Shape) {
    const previous = shapes.find((v) => v.id === s.id);
    if (!previous && shapes.length >= maxShapes) {
      notify(t("Höchstens 400 Objekte.", "Up to 400 objects."));
      return;
    }
    if (
      s.kind === "pen" &&
      used +
        s.points.length -
        (previous?.kind === "pen" ? previous.points.length : 0) >
        maxPoints
    ) {
      notify(
        t("Grenze von 36.000 Punkten erreicht.", "36,000 point limit reached."),
      );
      return;
    }
    if (JSON.stringify(previous) === JSON.stringify(s)) return;
    if (addOp({ op: "draw", target: s.id, value: s })) mark(s);
  }
  function erase(s: Shape) {
    if (addOp({ op: "erase", target: s.id, value: null })) mark();
  }
  function startShape(kind: Tool, at: Point): Shape | undefined {
    const id = nextId(original.board.shapes, ops);
    if (kind === "text") {
      write({
        id,
        kind,
        color,
        x: at[0],
        y: at[1],
        size: (svg.current?.clientWidth || 600) < 460 ? 48 : 32,
        text: "",
      });
      return;
    }
    if (kind === "pen") return { id, kind, color, width, points: [at] };
    if (
      kind === "line" ||
      kind === "arrow" ||
      kind === "rect" ||
      kind === "ellipse"
    ) {
      return {
        id,
        kind,
        color,
        width,
        x: at[0],
        y: at[1],
        x2: at[0],
        y2: at[1],
        ...(kind === "ellipse" || kind === "rect" ? { fill } : {}),
      };
    }
  }
  function position(e: Pointer<SVGSVGElement>): Point {
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    );
    return [at.x, at.y];
  }
  function down(e: Pointer<SVGSVGElement>) {
    if (e.button !== 0) return;
    const target = e.target as SVGElement;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    const client: Point = [e.clientX, e.clientY];
    contacts.current.set(e.pointerId, client);
    if (contacts.current.size >= 2) {
      gesture.current = null;
      sketch(undefined);
      pinch.current = {
        distance: Math.max(1, separation(contacts.current)),
        zoom,
      };
      return;
    }
    const raw = position(e),
      at = point(...raw);
    if (tool === "pan") {
      gesture.current = { at, mode: "pan", client, camera: offset };
      return;
    }
    if (raw[0] < 0 || raw[0] > W || raw[1] < 0 || raw[1] > H) return;
    const item = shapes.find(
      (s) => s.id === target.closest("[data-mark]")?.getAttribute("data-mark"),
    );
    if (!editable || tool === "pick") {
      const resizable = target.hasAttribute("data-size");
      const s = resizable ? active : item;
      mark(s);
      if (s && editable)
        gesture.current = {
          at,
          mode: resizable ? "resize" : "move",
          first: s,
          camera: offset,
          client,
        };
    } else if (tool === "erase") {
      if (item) erase(item);
    } else {
      const first = startShape(tool, at);
      if (first) {
        gesture.current = {
          at,
          first,
          next: first,
          mode: "create",
          camera: offset,
          client,
        };
        sketch(first);
      }
    }
  }
  function move(e: Pointer<SVGSVGElement>) {
    if (!contacts.current.has(e.pointerId)) return;
    contacts.current.set(e.pointerId, [e.clientX, e.clientY]);
    const pinchStart = pinch.current;
    if (pinchStart && contacts.current.size >= 2) {
      zoomBy(
        (pinchStart.zoom * separation(contacts.current)) / pinchStart.distance,
      );
      return;
    }
    const g = gesture.current;
    if (!g) return;
    if (g.mode === "pan") {
      const scale = e.currentTarget.getScreenCTM()!.a;
      const dx = (e.clientX - g.client[0]) / scale,
        dy = (e.clientY - g.client[1]) / scale;
      const mx = Math.max(0, (W - vw) / 2),
        my = Math.max(0, (H - vh) / 2);
      pan([clamp(g.camera[0] - dx, -mx, mx), clamp(g.camera[1] - dy, -my, my)]);
      return;
    }
    const start = g.first;
    if (!start) return;
    const [u, v] = point(...position(e));
    if (g.mode === "move") g.next = translate(start, u - g.at[0], v - g.at[1]);
    else if (g.mode === "resize") g.next = resize(start, [u, v]);
    else if (start.kind === "pen" && g.next?.kind === "pen") {
      const points = g.next.points;
      const last = points.at(-1)!;
      if (Math.hypot(last[0] - u, last[1] - v) < 1.5) return;
      if (points.length >= maxStroke) return;
      g.next = { ...start, points: [...points, [u, v]] };
    } else if (start.kind === "rect" || start.kind === "ellipse") {
      g.next = {
        ...start,
        x: Math.min(start.x, u),
        y: Math.min(start.y, v),
        x2: Math.max(start.x, u),
        y2: Math.max(start.y, v),
      };
    } else if (start.kind === "line" || start.kind === "arrow")
      g.next = { ...start, x2: u, y2: v };
    sketch(g.next);
  }
  function up(e: Pointer<SVGSVGElement>, cancel = false) {
    if (!contacts.current.has(e.pointerId)) return;
    if (!cancel && gesture.current?.mode === "create") move(e);
    contacts.current.delete(e.pointerId);
    if (contacts.current.size < 2) pinch.current = null;
    const next = gesture.current?.next;
    gesture.current = null;
    sketch(undefined);
    if (!next || cancel) return;
    if (
      (next.kind === "rect" || next.kind === "ellipse") &&
      (next.x === next.x2 || next.y === next.y2)
    )
      return;
    if (
      (next.kind === "line" || next.kind === "arrow") &&
      next.x === next.x2 &&
      next.y === next.y2
    )
      return;
    draw(next);
    if (next.kind !== "pen") setTool("pick");
  }
  function colorChoice(value: string) {
    ink(value);
    if (active) draw({ ...active, color: value });
  }
  function home() {
    setZoom(1);
    pan([0, 0]);
  }
  const defaultMessage =
    tool === "pan"
      ? t("Vergrößern und ziehen", "Zoom in and drag")
      : tool === "text"
        ? t("Position für den Text antippen", "Tap to place the label")
        : tool === "erase"
          ? t("Objekt zum Entfernen antippen", "Tap an object to remove it")
          : tool === "pick"
            ? t("Objekt auswählen", "Select an object")
            : t("Zum Zeichnen ziehen", "Drag to draw");
  return (
    <section className="boardArea" aria-label="Whiteboard">
      <div
        className="boardBar"
        role="group"
        aria-label={t("Zeichenwerkzeuge", "Drawing tools")}
      >
        {tools.map(
          ([mode, I, de, en]) =>
            (editable || mode === "pick" || mode === "pan") && (
              <Icon
                key={mode}
                label={t(de, en)}
                aria-pressed={tool === mode}
                onClick={() => choose(mode)}
              >
                <I />
              </Icon>
            ),
        )}
        <span className="grow" />
        {canDownload && (
          <Drop
            align="end"
            trigger={
              <Icon
                label={t("Whiteboard exportieren", "Export whiteboard")}
                disabled={!!ops.length}
              >
                <Download />
              </Icon>
            }
            items={["SVG", "PNG"].map((fmt) => ({
              label: fmt + " · v" + file.rev,
              click: () => exportBoard(file, fmt === "PNG"),
            }))}
          />
        )}
      </div>
      {editable && (
        <div className="boardStyle">
          <div
            className="boardSwatches"
            role="group"
            aria-label={t("Farbe", "Color")}
          >
            {palette.map(([value, de, en]) => (
              <button
                type="button"
                className="quiet"
                key={value}
                title={t(de, en)}
                aria-label={t(de, en)}
                aria-pressed={currentColor === value}
                onClick={() => colorChoice(value)}
              >
                <span style={{ background: value }}>
                  {currentColor === value && <Check />}
                </span>
              </button>
            ))}
          </div>
          {(active?.kind || tool) !== "text" && (
            <select
              aria-label={t("Strichstärke", "Line width")}
              value={currentWidth}
              onChange={(e) => {
                const n = Number(e.target.value);
                line(n);
                if (active && active.kind !== "text")
                  draw({ ...active, width: n });
              }}
            >
              {Array.from(new Set([2, 5, 9, 15, currentWidth]))
                .sort((n, m) => n - m)
                .map((n) => (
                  <option key={n} value={n}>
                    {n} px
                  </option>
                ))}
            </select>
          )}
          {(isArea || tool === "rect" || tool === "ellipse") && (
            <button
              type="button"
              className="quiet"
              aria-pressed={isArea ? !!active.fill : fill}
              onClick={() => {
                const enabled = !(isArea ? active.fill : fill);
                paint(enabled);
                if (isArea) draw({ ...active, fill: enabled });
              }}
            >
              {t("Füllen", "Fill")}
            </button>
          )}
          <span className="grow" />
          {active?.kind === "text" && (
            <Icon
              label={t("Text ändern", "Edit text")}
              onClick={() => write(active)}
            >
              <Type />
            </Icon>
          )}
          {active && (
            <Icon
              label={t("Objekt löschen", "Remove object")}
              onClick={() => erase(active)}
            >
              <Trash2 />
            </Icon>
          )}
          <Drop
            align="end"
            label={t("Weitere Zeichenaktionen", "More drawing actions")}
            items={[
              !!active && {
                label: t("Duplizieren", "Duplicate"),
                icon: Copy,
                click: () =>
                  draw({
                    ...translate(active, 30, 30),
                    id: nextId(original.board.shapes, ops),
                  }),
              },
              !!active && {
                label: t("In den Vordergrund", "Bring to front"),
                icon: BringToFront,
                disabled: active.id === shapes.at(-1)?.id,
                click: () => {
                  addOp({ op: "front", target: active.id, value: null });
                },
              },
              {
                label: t("Ansicht zurücksetzen", "Reset view"),
                icon: RedoDot,
                click: home,
              },
              {
                label: t("Whiteboard leeren", "Clear whiteboard"),
                icon: Trash2,
                danger: true,
                disabled: !shapes.length,
                click: () => {
                  if (
                    window.confirm(
                      t(
                        "Alle Objekte aus dem Entwurf entfernen?",
                        "Remove all objects from this draft?",
                      ),
                    ) &&
                    addOp({ op: "clear", target: "BOARD", value: null })
                  )
                    mark();
                },
              },
            ]}
          />
        </div>
      )}
      <div className="boardPaper">
        <svg
          ref={svg}
          role="application"
          aria-label={t("Zeichenfläche", "Drawing surface")}
          tabIndex={0}
          viewBox={[ox, oy, vw, vh].map(round).join(" ")}
          style={{ cursor: styleFor(tool) }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={(e) => up(e)}
          onPointerCancel={(e) => up(e, true)}
          onLostPointerCapture={(e) => up(e, true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              choose("pick");
              return;
            }
            if (!active || !editable) return;
            if (e.key === "Delete" || e.key === "Backspace") {
              e.preventDefault();
              erase(active);
            }
            if (e.key === "Enter" && active.kind === "text") {
              e.preventDefault();
              write(active);
            }
            const step = e.shiftKey ? 10 : 1;
            const dirs: Record<string, Point> = {
              ArrowLeft: [-step, 0],
              ArrowRight: [step, 0],
              ArrowUp: [0, -step],
              ArrowDown: [0, step],
            };
            if (dirs[e.key]) {
              e.preventDefault();
              draw(translate(active, ...dirs[e.key]));
            }
          }}
        >
          <defs>
            <pattern
              id={pattern}
              patternUnits="userSpaceOnUse"
              width={patternSize}
              height={patternSize}
            >
              <circle cx={15} cy={15} r={1.4} fill="#ced7e1" />
            </pattern>
            <clipPath id={cut}>
              <rect width={W} height={H} />
            </clipPath>
          </defs>
          <rect
            width={W}
            height={H}
            fill="#fff"
            stroke="#c3cfda"
            strokeWidth={2}
          />
          <rect width={W} height={H} fill={"url(#" + pattern + ")"} />
          <g clipPath={"url(#" + cut + ")"}>
            {shapes.map((s) => (
              <BoardMark
                key={s.id}
                shape={working?.id === s.id ? working : s}
                match={!!search && !hits.includes(s)}
              />
            ))}
            {working && !shapes.some((s) => s.id === working.id) && (
              <BoardMark shape={working} />
            )}
          </g>
          {shown && !drawing && (
            <g>
              <rect
                x={x - 8}
                y={y - 8}
                width={a - x + 16}
                height={b - y + 16}
                fill="none"
                stroke="#2864d2"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="5 3"
                pointerEvents="none"
              />
              {editable && tool === "pick" && (
                <circle
                  data-size="handle"
                  cx={moveEnd[0]}
                  cy={moveEnd[1]}
                  r={12 / zoom}
                  fill="#fff"
                  stroke="#2864d2"
                  strokeWidth={3 / zoom}
                  style={{ cursor: "nwse-resize" }}
                />
              )}
            </g>
          )}
        </svg>
      </div>
      <div className="boardCaption">
        <span role="status">
          {message ||
            (search ? hits.length + t(" Treffer", " matches") : defaultMessage)}
        </span>
        <select
          aria-label={t("Zeichenobjekt", "Drawing object")}
          value={active?.id || ""}
          onChange={(e) => {
            setTool("pick");
            mark(shapes.find((s) => s.id === e.target.value));
            svg.current?.focus();
          }}
        >
          <option value="">
            {shapes.length}{" "}
            {shapes.length === 1
              ? t("Objekt", "object")
              : t("Objekte", "objects")}
          </option>
          {shapes.map((s) => {
            const name = tools.find(([id]) => id === s.kind)!;
            return (
              <option key={s.id} value={s.id}>
                {s.id +
                  " · " +
                  (s.kind === "text"
                    ? s.text.slice(0, 40)
                    : t(name[2], name[3]))}
              </option>
            );
          })}
        </select>
      </div>
      {text && (
        <LabelDialog
          label={text}
          close={() => write(undefined)}
          save={(s) => {
            draw(s);
            setTool("pick");
            write(undefined);
          }}
        />
      )}
    </section>
  );
}

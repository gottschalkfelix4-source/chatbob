import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as Pointer,
} from "react";
import { Box, Minus, Plus, RotateCcw, Waypoints } from "lucide-react";
import { Icon } from "./ui";
import { lang, t, type Ref } from "./api";
import {
  camera,
  readGeometry,
  renderer,
  type Mesh,
  type Renderer,
  type View,
} from "./meshRenderer";

const initial: View = { yaw: -0.5, pitch: -0.45, zoom: 1, edges: false };
const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
const zoom = (n: number) => clamp(n, 0.35, 5);
const digits = (n: number) =>
  n.toLocaleString(lang === "de" ? "de-DE" : "en-US", {
    maximumSignificantDigits: 6,
  });
type Point = [number, number];
function distance(points: Map<number, Point>) {
  const [a, b] = [...points.values()];
  return Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
}
function Axes({ view }: { view: View }) {
  const m = camera(view.yaw, view.pitch);
  return (
    <svg className="modelAxes" viewBox="-42 -42 84 84" aria-hidden="true">
      {["X", "Y", "Z"].map((axis, i) => {
        const x = m[3 * i] * 29,
          y = -m[3 * i + 1] * 29;
        if (Math.hypot(x, y) < 7) return null;
        const color = ["#c24031", "#19875d", "#2563bd"][i];
        return (
          <g key={axis}>
            <line x2={x} y2={y} stroke={color} strokeWidth={2} />
            <text
              x={x * 1.22}
              y={y * 1.22 + 4}
              fill={color}
              textAnchor="middle"
              fontSize="12"
              fontWeight="600"
            >
              {axis}
            </text>
          </g>
        );
      })}
      <circle r={3} fill="#607489" />
    </svg>
  );
}

export default function ModelViewer({ mesh, file }: { mesh: Mesh; file: Ref }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    painter = useRef<Renderer | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const [view, setView] = useState(initial),
    [basic, fallback] = useState(false),
    [error, setError] = useState(false);
  const [mode, ready] = useState("");
  const latest = useRef(view);
  useEffect(() => {
    latest.current = view;
    const frame = requestAnimationFrame(() => painter.current?.paint(view));
    return () => cancelAnimationFrame(frame);
  }, [view]);
  useEffect(() => {
    const target = canvas.current!;
    setError(false);
    let graphics: Renderer;
    try {
      graphics = renderer(target, readGeometry(mesh), basic);
    } catch {
      if (!basic) fallback(true);
      else setError(true);
      return;
    }
    painter.current = graphics;
    ready(graphics.mode);
    function size() {
      const r = target.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dpr = Math.min(
        window.devicePixelRatio || 1,
        2,
        (graphics.mode === "canvas" ? 960 : 1900) / Math.max(r.width, r.height),
      );
      target.width = Math.max(1, Math.round(r.width * dpr));
      target.height = Math.max(1, Math.round(r.height * dpr));
      graphics.paint(latest.current);
    }
    function wheel(event: WheelEvent) {
      event.preventDefault();
      setView((v) => ({
        ...v,
        zoom: zoom(v.zoom * Math.exp(clamp(-event.deltaY / 500, -0.4, 0.4))),
      }));
    }
    function loss(e: Event) {
      e.preventDefault();
      fallback(true);
    }
    const observer = new ResizeObserver(size);
    observer.observe(target);
    size();
    target.addEventListener("wheel", wheel, { passive: false });
    target.addEventListener("webglcontextlost", loss);
    return () => {
      target.removeEventListener("wheel", wheel);
      target.removeEventListener("webglcontextlost", loss);
      observer.disconnect();
      graphics.close();
      painter.current = null;
    };
  }, [mesh, basic]);
  function orbit(x: number, y: number) {
    setView((v) => ({
      ...v,
      yaw: v.yaw + x,
      pitch: clamp(v.pitch + y, -Math.PI / 2, Math.PI / 2),
    }));
  }
  function move(e: Pointer<HTMLCanvasElement>) {
    const map = pointers.current,
      last = map.get(e.pointerId);
    if (!last) return;
    const span = map.size === 2 ? distance(map) : 0;
    map.set(e.pointerId, [e.clientX, e.clientY]);
    if (span) {
      const factor = distance(map) / span;
      setView((v) => ({ ...v, zoom: zoom(v.zoom * factor) }));
    } else if (map.size === 1)
      orbit((e.clientX - last[0]) * 0.012, (e.clientY - last[1]) * 0.012);
  }
  function release(e: Pointer<HTMLCanvasElement>) {
    pointers.current.delete(e.pointerId);
  }
  const presets: [string, number, number][] = [
    [t("Vorne", "Front"), 0, 0],
    [t("Oben", "Top"), 0, Math.PI / 2],
    [t("Rechts", "Right"), -Math.PI / 2, 0],
  ];
  return (
    <section
      className="modelArea"
      aria-label={t("3D-Vorschau", "3D preview")}
      data-engine={mode}
    >
      <div className="modelBar">
        <Icon
          label={t("Ansicht zurücksetzen", "Reset view")}
          onClick={() => setView(initial)}
        >
          <RotateCcw />
        </Icon>
        {presets.map(([label, yaw, pitch]) => (
          <button
            type="button"
            className="quiet"
            key={label}
            aria-pressed={view.yaw === yaw && view.pitch === pitch}
            onClick={() => setView({ ...view, yaw, pitch })}
          >
            {label}
          </button>
        ))}
        <Icon
          label={t("Dreiecksnetz", "Wireframe")}
          aria-pressed={view.edges}
          onClick={() => setView({ ...view, edges: !view.edges })}
        >
          <Waypoints />
        </Icon>
        <span className="grow" />
        <Icon
          label={t("Verkleinern", "Zoom out")}
          disabled={view.zoom <= 0.35}
          onClick={() => setView({ ...view, zoom: zoom(view.zoom / 1.2) })}
        >
          <Minus />
        </Icon>
        <button
          type="button"
          className="quiet"
          onClick={() => setView({ ...view, zoom: 1 })}
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <Icon
          label={t("Vergrößern", "Zoom in")}
          disabled={view.zoom >= 5}
          onClick={() => setView({ ...view, zoom: zoom(view.zoom * 1.2) })}
        >
          <Plus />
        </Icon>
      </div>
      <div className="modelStage">
        <canvas
          key={String(basic)}
          ref={canvas}
          tabIndex={0}
          role="application"
          aria-label={
            file.name +
            " · " +
            t(
              "Mit Pfeiltasten drehen, mit Plus und Minus zoomen, mit 0 zurücksetzen",
              "Arrow keys rotate, plus and minus zoom, 0 resets",
            )
          }
          onPointerDown={(e) => {
            if (e.button) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
          }}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onKeyDown={(e) => {
            const delta: Record<string, Point> = {
              ArrowLeft: [-0.15, 0],
              ArrowRight: [0.15, 0],
              ArrowUp: [0, -0.15],
              ArrowDown: [0, 0.15],
            };
            if (delta[e.key]) orbit(...delta[e.key]);
            else if (e.key === "+" || e.key === "=" || e.key === "-")
              setView({
                ...view,
                zoom: zoom(view.zoom * (e.key === "-" ? 0.85 : 1.2)),
              });
            else if (e.key === "0") setView(initial);
            else return;
            e.preventDefault();
          }}
        />
        {error ? (
          <div className="callout" role="alert">
            {t(
              "3D-Darstellung im Browser nicht verfügbar.",
              "3D display is unavailable in this browser.",
            )}
          </div>
        ) : (
          <Axes view={view} />
        )}
      </div>
      <div className="modelStats">
        <div>
          <Box aria-hidden="true" />
          <strong>{mesh.format}</strong>
          <span>
            {digits(mesh.triangles)}{" "}
            {mesh.triangles === 1
              ? t("Dreieck", "triangle")
              : t("Dreiecke", "triangles")}
          </span>
          <span>
            {t("Fläche", "Area")} {digits(mesh.area)}
          </span>
        </div>
        <div>
          <span>
            {mesh.size
              .map((n, i) => ["X", "Y", "Z"][i] + " " + digits(n))
              .join(" · ")}
          </span>
          <span>{t("Einheit unbekannt", "Units unspecified")}</span>
        </div>
        <small>
          {t(
            "Ziehen zum Drehen · Mausrad oder zwei Finger zum Zoomen",
            "Drag to rotate · Wheel or pinch to zoom",
          )}
          {mode === "canvas" &&
            t(" · Vereinfachte Ansicht", " · Simplified display")}
        </small>
      </div>
    </section>
  );
}

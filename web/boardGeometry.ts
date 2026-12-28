export type Point = [number, number];
export type Pen = { kind: "pen"; points: Point[]; width: number };
export type TextMark = {
  kind: "text";
  text: string;
  size: number;
  x: number;
  y: number;
};
export type Segment = {
  kind: "line" | "arrow" | "rect" | "ellipse";
  width: number;
  x: number;
  y: number;
  x2: number;
  y2: number;
  fill?: boolean;
};
export type Shape = { id: string; color: string } & (Pen | TextMark | Segment);
export type Tool = Shape["kind"] | "pick" | "erase" | "pan";
export const W = 1200,
  H = 800,
  maxPoints = 36000,
  maxStroke = 2048,
  maxShapes = 400;
export const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(v, hi));
export const round = (n: number) => Math.round(n * 100) / 100;
export const point = (x: number, y: number): Point => [
  round(clamp(x, 0, W)),
  round(clamp(y, 0, H)),
];

export function labelWidth(text: string, size: number) {
  return Math.min(
    W,
    Math.max(
      size,
      ...text.split("\n").map((line) => Array.from(line).length * size * 0.62),
    ),
  );
}
export function fitLabel(s: Shape & TextMark) {
  return {
    ...s,
    x: round(clamp(s.x, 0, W - labelWidth(s.text, s.size))),
    y: round(clamp(s.y, 0, H - s.size * s.text.split("\n").length * 1.25)),
  };
}
export function bounds(s: Shape) {
  if (s.kind === "pen") {
    const xs = s.points.map((p) => p[0]),
      ys = s.points.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if (s.kind === "text")
    return [
      s.x,
      s.y,
      Math.min(W, s.x + labelWidth(s.text, s.size)),
      s.y + s.size * s.text.split("\n").length * 1.25,
    ];
  return [
    Math.min(s.x, s.x2),
    Math.min(s.y, s.y2),
    Math.max(s.x, s.x2),
    Math.max(s.y, s.y2),
  ];
}
export function translate(s: Shape, deltaX: number, deltaY: number): Shape {
  const [x, y, a, b] = bounds(s),
    dx = clamp(deltaX, -x, W - a),
    dy = clamp(deltaY, -y, H - b);
  if (s.kind === "pen")
    return { ...s, points: s.points.map(([u, v]) => point(u + dx, v + dy)) };
  const moved = { x: round(s.x + dx), y: round(s.y + dy) };
  if (s.kind === "text") return { ...s, ...moved };
  return { ...s, ...moved, x2: round(s.x2 + dx), y2: round(s.y2 + dy) };
}
export function resize(s: Shape, [x, y]: Point): Shape {
  if (s.kind === "text") {
    return fitLabel({
      ...s,
      size: Math.round(
        clamp((y - s.y) / (s.text.split("\n").length * 1.25), 12, 64),
      ),
    });
  }
  if (s.kind === "pen") {
    const [l, t, r, b] = bounds(s);
    return {
      ...s,
      points: s.points.map(([u, v]) =>
        point(
          l + ((u - l) * Math.max(1, x - l)) / Math.max(1, r - l),
          t + ((v - t) * Math.max(1, y - t)) / Math.max(1, b - t),
        ),
      ),
    };
  }
  if (s.kind === "rect" || s.kind === "ellipse") {
    return {
      ...s,
      x2: Math.min(W, Math.max(s.x + 1, x)),
      y2: Math.min(H, Math.max(s.y + 1, y)),
    };
  }
  return x === s.x && y === s.y ? s : { ...s, x2: x, y2: y };
}
export function arrowHead(s: Segment) {
  const angle = Math.atan2(s.y2 - s.y, s.x2 - s.x);
  const length = Math.min(
    Math.max(12, s.width * 3),
    Math.hypot(s.x2 - s.x, s.y2 - s.y) * 0.6,
  );
  return [
    [s.x2, s.y2],
    ...[-0.5, 0.5].map((delta) => [
      s.x2 - length * Math.cos(angle + delta),
      s.y2 - length * Math.sin(angle + delta),
    ]),
  ]
    .map((p) => p.join(","))
    .join(" ");
}

function validPoint(p: unknown) {
  return (
    Array.isArray(p) &&
    p.length === 2 &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    p[0] >= 0 &&
    p[0] <= W &&
    p[1] >= 0 &&
    p[1] <= H
  );
}
// Stored drafts are untrusted. Only draw supported primitive values before the
// authoritative preview returns. Never spread a user's object onto an SVG node.
export function validShape(s: Shape) {
  if (
    !s ||
    typeof s.id !== "string" ||
    !/^F[1-9]\d{0,6}$/.test(s.id) ||
    typeof s.color !== "string" ||
    !/^#[\da-f]{6}$/i.test(s.color)
  )
    return false;
  if (
    s.kind !== "text" &&
    (!Number.isInteger(s.width) || s.width < 1 || s.width > 18)
  )
    return false;
  if (s.kind === "pen")
    return (
      Array.isArray(s.points) &&
      s.points.length > 0 &&
      s.points.length <= maxStroke &&
      s.points.every(validPoint)
    );
  if (!validPoint([s.x, s.y])) return false;
  if (s.kind === "text")
    return (
      typeof s.text === "string" &&
      s.text.length <= 480 &&
      Number.isInteger(s.size) &&
      s.size >= 12 &&
      s.size <= 64
    );
  return (
    ["line", "arrow", "rect", "ellipse"].includes(s.kind) &&
    validPoint([s.x2, s.y2])
  );
}

export function preview(shapes: Shape[], ops: Record<string, any>[]) {
  const byId = new Map(shapes.map((s) => [s.id, s]));
  for (const op of ops.slice(0, 250)) {
    if (op?.op === "draw" && op.target === op.value?.id && validShape(op.value))
      byId.set(op.target, op.value);
    else if (op?.op === "erase") byId.delete(op.target);
    else if (op?.op === "clear") byId.clear();
    else if (op?.op === "front") {
      const s = byId.get(op.target);
      if (s) {
        byId.delete(s.id);
        byId.set(s.id, s);
      }
    }
  }
  return [...byId.values()].slice(0, maxShapes);
}
export function nextId(shapes: Shape[], ops: Record<string, any>[]) {
  const used = new Set([
    ...shapes.map((s) => s.id),
    ...ops.map((op) => op?.target),
  ]);
  let n = 1;
  while (used.has("F" + n)) n++;
  return "F" + n;
}

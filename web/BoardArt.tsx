import { memo, useState } from "react";
import {
  arrowHead,
  fitLabel,
  H,
  W,
  type Shape,
  type TextMark,
} from "./boardGeometry";
import { Field, Modal } from "./ui";
import { call, download, t, type Ref } from "./api";

export const BoardMark = memo(function BoardMark({
  shape: s,
  match = false,
}: {
  shape: Shape;
  match?: boolean;
}) {
  const stroke = s.kind === "text" ? 1 : s.width;
  const common = {
    fill: s.kind !== "pen" && s.kind !== "text" && s.fill ? s.color : "none",
    fillOpacity: 0.18,
    stroke: s.color,
    strokeWidth: stroke,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <g data-mark={s.id} opacity={match ? 0.25 : 1}>
      <title>{s.id + (s.kind === "text" ? " · " + s.text : "")}</title>
      {s.kind === "pen" ? (
        s.points.length === 1 ? (
          <circle
            cx={s.points[0][0]}
            cy={s.points[0][1]}
            r={s.width / 2}
            fill={s.color}
          />
        ) : (
          <>
            <polyline
              {...common}
              points={s.points.map((p) => p.join(",")).join(" ")}
            />
            <polyline
              points={s.points.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke="transparent"
              strokeWidth={Math.max(stroke, 20)}
            />
          </>
        )
      ) : s.kind === "text" ? (
        s.text.split("\n").map((line, i) => (
          <text
            key={i}
            x={s.x}
            y={s.y + s.size * (1 + i * 1.25)}
            xmlSpace="preserve"
            fill={s.color}
            fontFamily="Arial, sans-serif"
            fontSize={s.size}
            textLength={
              Array.from(line).length * s.size * 0.62 > W - s.x
                ? W - s.x
                : undefined
            }
            lengthAdjust="spacingAndGlyphs"
          >
            {line}
          </text>
        ))
      ) : s.kind === "rect" ? (
        <rect
          {...common}
          pointerEvents="all"
          x={s.x}
          y={s.y}
          width={s.x2 - s.x}
          height={s.y2 - s.y}
        />
      ) : s.kind === "ellipse" ? (
        <ellipse
          {...common}
          pointerEvents="all"
          cx={(s.x + s.x2) / 2}
          cy={(s.y + s.y2) / 2}
          rx={(s.x2 - s.x) / 2}
          ry={(s.y2 - s.y) / 2}
        />
      ) : (
        <>
          <line {...common} x1={s.x} y1={s.y} x2={s.x2} y2={s.y2} />
          <line
            stroke="transparent"
            strokeWidth={Math.max(stroke, 20)}
            x1={s.x}
            y1={s.y}
            x2={s.x2}
            y2={s.y2}
          />
          {s.kind === "arrow" && (
            <polygon fill={s.color} points={arrowHead(s)} />
          )}
        </>
      )}
    </g>
  );
});

export function LabelDialog({
  label,
  close,
  save,
}: {
  label: Shape & TextMark;
  close: () => void;
  save: (value: Shape & TextMark) => void;
}) {
  const [text, write] = useState(label.text),
    [size, set] = useState(label.size);
  const lines = text.trim().split("\n");
  const valid =
    !!text.trim() &&
    lines.length <= 5 &&
    lines.every((line) => Array.from(line).length <= 64);
  return (
    <Modal
      title={t("Text auf dem Whiteboard", "Whiteboard label")}
      close={close}
      size="medium"
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save(fitLabel({ ...label, text: text.trim(), size }));
        }}
      >
        <Field
          label={t("Beschriftung", "Label")}
          hint={t(
            "Bis zu fünf Zeilen mit je 64 Zeichen, insgesamt 240 Zeichen.",
            "Up to five lines, 64 characters each, 240 characters in total.",
          )}
        >
          <textarea
            rows={4}
            autoFocus
            maxLength={240}
            value={text}
            onChange={(e) => write(e.target.value)}
          />
        </Field>
        <Field label={t("Schriftgröße", "Font size")}>
          <select value={size} onChange={(e) => set(Number(e.target.value))}>
            {Array.from(new Set([16, 24, 32, 40, 48, 64, size]))
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n} px
                </option>
              ))}
          </select>
        </Field>
        <div className="formbuttons">
          <button type="button" onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="primary" type="submit" disabled={!valid}>
            {t("Text übernehmen", "Apply text")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export async function exportBoard(file: Ref, png: boolean) {
  // Fetch the authoritative saved version under export and download rights.
  const svg = await call<Blob>(
    "files/" + file.id + "/download?format=svg&rev=" + file.rev,
    "GET",
    undefined,
    undefined,
    true,
  );
  const name = file.name.replace(/\.[^.]+$/, "") + "-v" + file.rev;
  if (!png) {
    download(svg, name + ".svg");
    return;
  }
  const src = URL.createObjectURL(svg);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = W * 2;
    canvas.height = H * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx)
      throw new Error(
        t("PNG-Export nicht verfügbar", "PNG export unavailable"),
      );
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!image)
      throw new Error(
        t("Bild konnte nicht erstellt werden", "Cannot create image"),
      );
    download(image, name + ".png");
  } finally {
    URL.revokeObjectURL(src);
  }
}

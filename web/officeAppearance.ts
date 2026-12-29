import type { CSSProperties } from "react";
import type { Obj } from "./api";

// Only literal RGB reaches HTML or SVG. In particular SVG paint servers,
// arbitrary attributes and references from imported files stay inert.
export function officeRgb(value: unknown) {
  return typeof value === "string" && /^[A-F0-9]{6}$/.test(value)
    ? "#" + value
    : undefined;
}

export function paint(style?: Obj) {
  return {
    color: officeRgb(style?.ink),
    backgroundColor: officeRgb(style?.fill),
  };
}

export function wordPaint(style?: Obj): CSSProperties {
  if (!style) return {};
  const left = officeRgb(style.left);
  const bottom = officeRgb(style.bottom);
  const space = (pt: unknown) =>
    typeof pt === "number" && pt >= 0 && pt <= 16 ? pt / 11 + "em" : undefined;
  return {
    ...paint(style),
    borderLeft: left ? "0.19em solid " + left : undefined,
    borderBottom: bottom ? "0.1em solid " + bottom : undefined,
    paddingLeft: left ? "0.8em" : undefined,
    marginTop: space(style.before),
    marginBottom: space(style.after),
  };
}

export function wordType(style?: Obj) {
  const size = style?.size;
  if (!Number.isFinite(size) || size < 8 || size > 32) return undefined;
  return {
    fontSize:
      size > 18
        ? "min(" + size / 11 + "em, max(1.38em, 8.3cqw))"
        : size / 11 + "em",
    lineHeight: size >= 14 ? 1.24 : 1.52,
  };
}

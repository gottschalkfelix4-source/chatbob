"""A small, data-only vector format for versioned workspace documents."""

from __future__ import annotations

import json
import math
import re
from xml.etree import ElementTree as ET

from fastapi import HTTPException

from .db import check, encode

WIDTH, HEIGHT = 1200, 800
MAX_BYTES = 1_000_000
MAX_SHAPES = 400
MAX_POINTS = 36_000
MAX_STROKE = 2_048
COLORS = re.compile(r"#[a-fA-F0-9]{6}")
IDENTITY = re.compile(r"F[1-9]\d{0,6}", re.ASCII)
KINDS = {
    "pen": "Stift",
    "line": "Linie",
    "arrow": "Pfeil",
    "rect": "Rechteck",
    "ellipse": "Ellipse",
    "text": "Text",
}
DOCUMENT = {"format": "chatbob-board", "version": 1, "width": WIDTH, "height": HEIGHT}


def _exact(value, keys):
    check(isinstance(value, dict) and value.keys() == keys, "Ungültige Whiteboard-Felder", 422)


def _mapping(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs), "Doppelte Whiteboard-Felder", 422)
    return result


def _coordinate(n, limit):
    check(
        type(n) in (int, float) and 0 <= n <= limit and round(n, 2) == n,
        "Koordinaten der Zeichnung prüfen",
        422,
    )


def _point(x, y):
    _coordinate(x, WIDTH)
    _coordinate(y, HEIGHT)


def validate_shape(shape):
    check(isinstance(shape, dict), "Ungültige Form", 422)
    kind = shape.get("kind")
    check(isinstance(kind, str) and kind in KINDS, "Unbekanntes Zeichenwerkzeug", 422)
    common = {"id", "kind", "color"}
    if kind == "text":
        _exact(shape, common | {"x", "y", "size", "text"})
    elif kind == "pen":
        _exact(shape, common | {"width", "points"})
    else:
        _exact(
            shape,
            common | {"x", "y", "x2", "y2", "width"} | ({"fill"} if kind in ("rect", "ellipse") else set()),
        )
    check(isinstance(shape["id"], str) and IDENTITY.fullmatch(shape["id"]), "Ungültige Formkennung", 422)
    check(isinstance(shape["color"], str) and COLORS.fullmatch(shape["color"]), "Ungültige Farbe", 422)
    if kind != "pen":
        _point(shape["x"], shape["y"])
    if kind == "text":
        value, size = shape["text"], shape["size"]
        check(
            type(size) is int
            and 12 <= size <= 64
            and isinstance(value, str)
            and value.strip()
            and len(value) <= 240
            and not re.search(r"[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]", value),
            "Text oder Schriftgröße prüfen",
            422,
        )
        lines = value.split("\n")
        check(
            len(lines) <= 5
            and max(map(len, lines)) <= 64
            and shape["x"] <= WIDTH - size
            and shape["y"] + size * len(lines) * 1.25 <= HEIGHT,
            "Textfeld passt nicht auf das Whiteboard",
            422,
        )
    else:
        check(type(shape["width"]) is int and 1 <= shape["width"] <= 18, "Strichstärke prüfen", 422)
        if kind == "pen":
            points = shape["points"]
            check(
                isinstance(points, list) and 1 <= len(points) <= MAX_STROKE,
                "Stiftstrich zu lang oder leer",
                422,
            )
            for pair in points:
                check(isinstance(pair, list) and len(pair) == 2, "Ungültiger Zeichenpunkt", 422)
                _point(*pair)
        else:
            _point(shape["x2"], shape["y2"])
            if kind in ("rect", "ellipse"):
                check(
                    type(shape["fill"]) is bool and shape["x"] < shape["x2"] and shape["y"] < shape["y2"],
                    "Fläche und Füllung prüfen",
                    422,
                )
            else:
                check((shape["x"], shape["y"]) != (shape["x2"], shape["y2"]), "Leere Linie", 422)
    return shape


def validate_board(doc):
    _exact(doc, DOCUMENT.keys() | {"shapes"})
    check(
        all(type(doc[key]) is type(value) and doc[key] == value for key, value in DOCUMENT.items()),
        "Whiteboard-Version oder Format nicht unterstützt",
        422,
    )
    shapes = doc["shapes"]
    check(isinstance(shapes, list) and len(shapes) <= MAX_SHAPES, "Höchstens 400 Zeichenobjekte", 413)
    seen = set()
    points = 0
    for shape in shapes:
        validate_shape(shape)
        check(shape["id"] not in seen, "Doppelte Formkennung", 422)
        seen.add(shape["id"])
        points += len(shape.get("points", ()))
        check(points <= MAX_POINTS, "Höchstens 36.000 Zeichenpunkte", 413)
    return doc


def load(raw):
    check(0 < len(raw) <= MAX_BYTES, "Whiteboard zu groß oder leer", 413)
    try:
        return validate_board(json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_mapping))
    except (ValueError, RecursionError, OverflowError):
        raise HTTPException(422, "Whiteboard beschädigt · gültige .board-Datei wählen") from None


def pack(shapes):
    value = encode(validate_board({**DOCUMENT, "shapes": shapes})).encode()
    check(len(value) <= MAX_BYTES, "Whiteboard zu groß", 413)
    return value


def new_board(text=""):
    check(isinstance(text, str), "Whiteboard-Text prüfen", 422)
    if not text.strip():
        return pack([])
    return pack(
        [
            {
                "id": "F1",
                "kind": "text",
                "x": 60,
                "y": 45,
                "size": 36,
                "color": "#17314f",
                "text": text.strip(),
            }
        ]
    )


def edit_board(raw, ops):
    shapes = {shape["id"]: shape for shape in load(raw)["shapes"]}
    for op in ops:
        _exact(op, {"op", "target", "value"})
        action, key, value = op["op"], op["target"], op["value"]
        check(isinstance(key, str), "Ungültige Formkennung", 422)
        if action == "draw":
            shape = validate_shape(value)
            check(key == shape["id"], "Formkennung stimmt nicht überein", 422)
            shapes[key] = shape
        elif action == "clear" and key == "BOARD" and value is None:
            shapes.clear()
        elif action in ("erase", "front") and value is None:
            check(key in shapes, "Form wurde bereits entfernt", 409)
            shape = shapes.pop(key)
            if action == "front":
                shapes[key] = shape
        else:
            raise HTTPException(422, "Whiteboard-Aktion nicht unterstützt")
        check(len(shapes) <= MAX_SHAPES, "Höchstens 400 Zeichenobjekte", 413)
    return pack(list(shapes.values()))


def summary(shape):
    if shape is None:
        return None
    kind = shape["kind"]
    text = KINDS[kind] + " " + shape["color"]
    if kind == "pen":
        x, y = shape["points"][0]
        return f"{text} · {len(shape['points'])} Punkte · ab ({x}, {y}) · {shape['width']} px"
    text += f" · ({shape['x']}, {shape['y']})"
    if kind == "text":
        return f"{text} · {shape['size']} px · {shape['text']}"
    return f"{text} – ({shape['x2']}, {shape['y2']}) · {shape['width']} px" + (
        " · gefüllt" if shape.get("fill") else ""
    )


def render_board(raw):
    doc = load(raw)
    shapes = doc["shapes"]
    count = "1 Objekt" if len(shapes) == 1 else f"{len(shapes)} Objekte"
    return {
        "type": "board",
        "board": doc,
        "warnings": [],
        "anchors": [{"anchor": "BOARD", "text": f"Whiteboard · {count} · {WIDTH} × {HEIGHT}"}]
        + [{"anchor": s["id"], "text": summary(s)} for s in shapes],
    }


def board_diff(before, after, ops):
    old = {s["id"]: s for s in before["board"]["shapes"]}
    new = {s["id"]: s for s in after["board"]["shapes"]}
    moved = {op["target"] for op in ops if op["op"] == "front"}
    out = []
    for key in old.keys() | new.keys():
        if old.get(key) != new.get(key):
            out.append(
                {
                    "target": key,
                    "before": summary(old.get(key)),
                    "value": summary(new.get(key)),
                    "direct": True,
                }
            )
        elif key in moved and list(old).index(key) != list(new).index(key):
            out.append(
                {
                    "target": key,
                    "before": f"Ebene {list(old).index(key) + 1}",
                    "value": f"Ebene {list(new).index(key) + 1}",
                    "direct": True,
                }
            )
    return sorted(out, key=lambda x: int(x["target"][1:]))


def poly(points):
    return " ".join(f"{x:.8g},{y:.8g}" for x, y in points)


def arrow(x, y, end_x, end_y, width):
    angle = math.atan2(end_y - y, end_x - x)
    size = min(max(12, width * 3), math.hypot(end_x - x, end_y - y) * 0.6)
    return [(end_x, end_y)] + [
        (end_x - size * math.cos(angle + delta), end_y - size * math.sin(angle + delta))
        for delta in (-0.5, 0.5)
    ]


def export_svg(raw):
    """Emit only known SVG primitives from validated numbers, literal colors and escaped plain text."""
    doc = load(raw)
    root = ET.Element(
        "svg",
        xmlns="http://www.w3.org/2000/svg",
        width=str(WIDTH),
        height=str(HEIGHT),
        viewBox=f"0 0 {WIDTH} {HEIGHT}",
    )
    ET.SubElement(root, "rect", width="100%", height="100%", fill="#ffffff")
    for item in doc["shapes"]:
        kind, color = item["kind"], item["color"]
        if kind == "text":
            size = item["size"]
            for i, line in enumerate(item["text"].split("\n")):
                args = {
                    "x": str(item["x"]),
                    "y": str(item["y"] + size * (1 + i * 1.25)),
                    "font-size": str(size),
                    "font-family": "Arial, sans-serif",
                    "fill": color,
                    "{http://www.w3.org/XML/1998/namespace}space": "preserve",
                }
                if len(line) * size * 0.62 > WIDTH - item["x"]:
                    args.update(textLength=str(WIDTH - item["x"]), lengthAdjust="spacingAndGlyphs")
                ET.SubElement(root, "text", args).text = line
            continue
        width = item["width"]
        common = {
            "stroke": color,
            "fill": color if item.get("fill") else "none",
            "stroke-width": str(width),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
        }
        if item.get("fill"):
            common["fill-opacity"] = "0.18"
        if kind == "pen":
            if len(item["points"]) == 1:
                x, y = item["points"][0]
                ET.SubElement(root, "circle", cx=str(x), cy=str(y), r=str(width / 2), fill=color)
            else:
                ET.SubElement(root, "polyline", common, points=poly(item["points"]))
            continue
        x, y, a, b = (item[key] for key in ("x", "y", "x2", "y2"))
        if kind == "rect":
            ET.SubElement(root, "rect", common, x=str(x), y=str(y), width=str(a - x), height=str(b - y))
        elif kind == "ellipse":
            ET.SubElement(
                root,
                "ellipse",
                common,
                cx=str((x + a) / 2),
                cy=str((y + b) / 2),
                rx=str((a - x) / 2),
                ry=str((b - y) / 2),
            )
        else:
            ET.SubElement(root, "line", common, x1=str(x), y1=str(y), x2=str(a), y2=str(b))
            if kind == "arrow":
                ET.SubElement(root, "polygon", fill=color, points=poly(arrow(x, y, a, b, width)))
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)

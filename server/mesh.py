"""Geometry-only import for bounded STL and Wavefront OBJ previews.

No material loader, filesystem lookup, texture resolver, dynamic plugins or external processes.
"""

from __future__ import annotations

import base64
import math
import re
import struct
from array import array
from io import BytesIO

from fastapi import HTTPException

from .db import check

MAX_BYTES = 8 * 1024 * 1024
MAX_FACES = 50_000
MAX_VERTICES = 80_000
MAX_COORD = 10_000_000
MAX_LINES = MAX_FACES * 8 + 4
FLOAT = re.compile(rb"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?")
INDEX = re.compile(rb"-?[1-9]\d{0,6}")
STL_RECORD = struct.Struct("<12fH")
TRIANGLE = struct.Struct("<9f")


def _number(raw):
    check(len(raw) <= 32 and FLOAT.fullmatch(raw), "Ungültige 3D-Koordinate", 422)
    value = float(raw)
    check(abs(value) <= MAX_COORD, "3D-Koordinate außerhalb des Bereichs", 422)
    return value


def _lines(raw):
    for i, line in enumerate(BytesIO(raw), 1):
        check(i <= MAX_LINES and len(line) <= 4096, "3D-Datei enthält zu viele oder zu lange Zeilen", 413)
        check(b"\0" not in line, "Ungültige Textgeometrie", 422)
        parts = line.partition(b"#")[0].split()
        if parts:
            yield parts


def _index(raw, count):
    check(INDEX.fullmatch(raw), "Ungültiger OBJ-Index", 422)
    n = int(raw)
    n = n - 1 if n > 0 else count + n
    check(0 <= n < count, "OBJ verweist auf unbekannte Punkte", 422)
    return n


def _vertex(part, vertices, textures, normals):
    indices = part.split(b"/")
    check(1 <= len(indices) <= 3, "Ungültiges OBJ-Dreieck", 422)
    index = _index(indices[0], len(vertices))
    if len(indices) > 1 and (indices[1] or len(indices) == 2):
        _index(indices[1], textures)
    if len(indices) == 3:
        _index(indices[2], normals)
    return vertices[index]


def _cross(a, b, c):
    x, y, z = (b[i] - a[i] for i in range(3))
    u, v, w = (c[i] - a[i] for i in range(3))
    return y * w - z * v, z * u - x * w, x * v - y * u


def _dot(a, b):
    return sum(u * v for u, v in zip(a, b, strict=True))


def _obj(raw):
    vertices = []
    textures = normals = 0
    for cmd, *fields in _lines(raw.removeprefix(b"\xef\xbb\xbf")):
        if cmd in (b"v", b"vt", b"vn"):
            check(len(fields) in ((1, 2, 3) if cmd == b"vt" else (3,)), "OBJ-Koordinaten prüfen", 422)
            data = tuple(_number(value) for value in fields)
            if cmd == b"v":
                vertices.append(data)
            elif cmd == b"vt":
                textures += 1
            else:
                normals += 1
            check(max(len(vertices), textures, normals) <= MAX_VERTICES, "Zu viele OBJ-Punkte", 413)
        elif cmd == b"f":
            check(len(fields) in (3, 4), "OBJ vor dem Import in Dreiecke oder konvexe Vierecke teilen", 422)
            points = [_vertex(value, vertices, textures, normals) for value in fields]
            a, b, c = points[:3]
            if len(points) == 4:
                d = points[3]
                normal = _cross(a, b, c)
                # A nonplanar, concave or crossed face has no unique safe fan triangulation.
                size = max(math.dist(a, p) for p in (b, c, d))
                check(
                    all(
                        _dot(normal, _cross(points[i], points[(i + 1) % 4], points[(i + 2) % 4])) > 0
                        for i in range(1, 4)
                    )
                    and abs(_dot(normal, tuple(d[i] - a[i] for i in range(3))))
                    <= size * math.hypot(*normal) * 1e-5,
                    "Uneindeutiges Viereck · vor dem Import in Dreiecke teilen",
                    422,
                )
                yield a, c, d
            yield a, b, c
        elif cmd not in (b"o", b"g", b"s"):
            raise HTTPException(
                422, "Nur OBJ-Geometrie · Materialien, externe Referenzen und Anweisungen entfernen"
            )


def _stl(raw):
    count = int.from_bytes(raw[80:84], "little")
    if len(raw) >= 84 and len(raw) == 84 + count * STL_RECORD.size:
        check(count <= MAX_FACES, "Höchstens 50.000 Dreiecke", 413)
        for record in STL_RECORD.iter_unpack(memoryview(raw)[84:]):
            check(
                all(abs(n) <= MAX_COORD for n in record[:-1]) and record[12] == 0,
                "Ungültige STL-Koordinaten oder Zusatzdaten",
                422,
            )
            yield record[3:6], record[6:9], record[9:12]
        return
    lines = iter(_lines(raw.removeprefix(b"\xef\xbb\xbf")))
    error = "STL beschädigt · vollständige Text- oder Binärdatei wählen"
    check(next(lines, [b""])[0].lower() == b"solid", error, 422)
    for line in lines:
        if line[0].lower() == b"endsolid":
            check(next(lines, None) is None, error, 422)
            return
        check(len(line) == 5 and line[0].lower() == b"facet" and line[1].lower() == b"normal", error, 422)
        for token in line[2:]:
            _number(token)
        check([word.lower() for word in next(lines, [])] == [b"outer", b"loop"], error, 422)
        points = []
        for _ in range(3):
            parts = next(lines, [])
            check(len(parts) == 4 and parts[0].lower() == b"vertex", error, 422)
            points.append(tuple(_number(token) for token in parts[1:]))
        for marker in (b"endloop", b"endfacet"):
            check([word.lower() for word in next(lines, [])] == [marker], error, 422)
        yield tuple(points)
    raise HTTPException(422, error)


def render_mesh(raw, ext):
    check(0 < len(raw) <= MAX_BYTES, "3D-Dateien bis 8 MiB", 413)
    check(ext in ("obj", "stl"), "Nur STL und OBJ", 415)
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    coords = array("d")
    area, skipped = 0.0, 0
    faces = _obj(raw) if ext == "obj" else _stl(raw)
    for i, (a, b, c) in enumerate(faces, 1):
        check(i <= MAX_FACES, "Höchstens 50.000 Dreiecke", 413)
        twice_area = math.hypot(*_cross(a, b, c))
        if twice_area < 1e-16:
            skipped += 1
            continue
        area += twice_area / 2
        for vertex in (a, b, c):
            for axis, value in enumerate(vertex):
                lo[axis] = min(lo[axis], value)
                hi[axis] = max(hi[axis], value)
            coords.extend(vertex)
    check(coords, "Keine darstellbaren Dreiecke in der Datei", 422)
    dimensions = [hi[i] - lo[i] for i in range(3)]
    half = [value / 2 for value in dimensions]
    scale = 2 / max(dimensions)
    triangles = len(coords) // 9
    # Subtract the large origin first so even a tiny shape with an odd number
    # of representable intervals spans exactly [-1, 1] on its longest axis.
    packed = bytearray(triangles * TRIANGLE.size)
    for n in range(triangles):
        TRIANGLE.pack_into(
            packed,
            n * TRIANGLE.size,
            *((coords[n * 9 + i] - lo[i % 3] - half[i % 3]) * scale for i in range(9)),
        )
    kind = ext.upper()
    size = " × ".join(f"{n:.6g}" for n in dimensions)
    count = "1 Dreieck" if triangles == 1 else f"{triangles} Dreiecke"
    label = f"{kind} · {count} · Abmessungen X, Y, Z {size} · Einheit unbekannt"
    return {
        "type": "mesh",
        "readonly": True,
        "warnings": [f"{skipped} flächenlose Dreiecke ausgelassen"] if skipped else [],
        "anchors": [{"anchor": "3D", "text": label}],
        "mesh": {
            "format": kind,
            "triangles": triangles,
            "size": dimensions,
            "area": area,
            "positions": base64.b64encode(packed).decode("ascii"),
        },
    }

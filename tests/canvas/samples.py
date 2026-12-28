"""Synthetic geometric samples without materials, models or dependencies."""

import struct
from math import cos, pi, sin


def drawing():
    color = "#2463d1"
    return [
        {
            "id": "F1",
            "kind": "rect",
            "x": 40,
            "y": 60,
            "x2": 350,
            "y2": 180,
            "fill": True,
            "color": color,
            "width": 4,
        },
        {
            "id": "F2",
            "kind": "text",
            "x": 80,
            "y": 80,
            "size": 32,
            "text": "Notiz <A>\n& B",
            "color": "#17314f",
        },
        {"id": "F3", "kind": "arrow", "x": 350, "y": 120, "x2": 600, "y2": 450, "width": 6, "color": color},
        {"id": "F4", "kind": "line", "x": 600, "y": 570, "x2": 900, "y2": 570, "width": 3, "color": color},
        {
            "id": "F5",
            "kind": "ellipse",
            "x": 600,
            "y": 410,
            "x2": 850,
            "y2": 540,
            "fill": False,
            "width": 4,
            "color": color,
        },
        {
            "id": "F6",
            "kind": "pen",
            "points": [[12, 40], [32, 50], [100, 20]],
            "width": 2,
            "color": "#cd441b",
        },
        {"id": "F7", "kind": "pen", "points": [[342, 10]], "width": 7, "color": "#cd441b"},
    ]


def draw(shape):
    return {"target": shape["id"], "op": "draw", "value": shape}


def sample_obj():
    return b"""# 40 x 30 x 20 prism
o Sample
v -20 0 -10
v 20 0 -10
v 20 30 -10
v -20 30 -10
v -20 0 10
v 20 0 10
v 20 30 10
v -20 30 10
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 3 4 8 7
f 1 5 8 4
f -7 -6 -2 -3
"""


def text_stl():
    return b"""solid triangle
 facet normal 0 0 1
  outer loop
   vertex 0 0 0
   vertex 30 0 0
   vertex 0 20 0
  endloop
 endfacet
endsolid triangle
"""


def binary_stl(faces):
    buf = bytearray(b"solid sample".ljust(80, b"\x00") + struct.pack("<I", len(faces)))
    for a, b, c in faces:
        buf.extend(struct.pack("<12fH", 0, 0, 0, *a, *b, *c, 0))
    return bytes(buf)


def wheel():
    """A twelve-tooth wheel with a round bore and bevelled shoulders."""
    edges = 12 * 4
    rings = []
    for mode, height in [(0, -6), (0, 6), (1, 6), (2, 4.5), (2, -4.5), (1, -6)]:
        points = []
        for i in range(edges):
            radius = 9 if mode == 0 else (33 if i % 4 in (1, 2) else 27) - (1 if mode == 1 else 0)
            angle = 2 * pi * i / edges
            points.append((cos(angle) * radius, sin(angle) * radius, height))
        rings.append(points)
    faces = []
    for k, ring in enumerate(rings):
        nxt = rings[(k + 1) % len(rings)]
        for i in range(edges):
            a, b, c, d = ring[i - 1], ring[i], nxt[i], nxt[i - 1]
            faces.extend([(a, b, c), (a, c, d)])
    return binary_stl(faces)

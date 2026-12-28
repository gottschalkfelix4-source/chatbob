"""End-to-end data format, document version and authorization checks, no live services."""

import base64
import math
import struct
from xml.etree import ElementTree as ET

import pytest
from fastapi import HTTPException

from server import board, mesh
from server.db import db, encode
from server.policy import grant, resource
from tests.helpers import account, ok, start

from .samples import binary_stl, draw, drawing, sample_obj, text_stl, wheel


def upload(a, raw, ext):
    return a.post("/api/files", files={"file": ("Test." + ext, raw)})


def path(f):
    return "/api/files/" + f["id"]


def blank(a, **params):
    return ok(a.post("/api/files/new", json={"name": "Technik.board", **params}))


def operation(a, f, changes, base=1, mode="commit", **extra):
    return a.post(path(f) + "/" + mode, json={"changes": changes, "base": base, **extra})


def test_board_shapes_drafts_named_versions_conflicts_and_export():
    a = start()
    f = blank(a, local=True)
    assert f["meta"]["type"] == "board" and f["local"]
    shapes = drawing()
    ops = list(map(draw, shapes))
    preview = ok(operation(a, f, ops, mode="preview"))
    assert preview["view"]["board"]["shapes"] == shapes and len(preview["changes"]) == len(ops)
    assert ok(a.get(path(f) + "/view"))["view"]["board"]["shapes"] == []
    key = "/api/drafts/edit:" + f["id"]
    etag = ok(a.put(key, json={"base": 1, "changes": ops, "_ifMatch": None}))["_etag"]
    assert a.put(key, json={"base": 1, "changes": ops, "_ifMatch": None}).status_code == 409
    assert operation(a, f, ops, _ifMatch=None).status_code == 409
    saved = ok(operation(a, f, ops, _ifMatch=etag))
    assert saved["rev"] == 2 and not ok(a.get(key))
    assert operation(a, f, ops).status_code == 409
    svg = a.get(path(f) + "/download?format=svg&rev=2")
    assert svg.status_code == 200 and svg.headers["content-type"] == "image/svg+xml"
    assert svg.headers["content-disposition"].startswith("attachment;")
    root = ET.fromstring(svg.content)
    assert len(root.findall("{*}text")) == 2 and root.find("{*}text").text == "Notiz <A>"
    assert len(root.findall("{*}polygon")) == 1
    assert all(
        not attr.startswith("on") and "href" not in attr for elem in root.iter() for attr in elem.attrib
    )
    raw = a.get(path(f) + "/download?rev=2").content
    imported = ok(upload(a, raw, "board"))
    assert ok(a.get(path(imported) + "/view"))["view"]["board"]["shapes"] == shapes
    changes = [
        {"op": "erase", "target": "F5", "value": None},
        {"op": "front", "target": "F1", "value": None},
        draw({**shapes[1], "text": "Änderung"}),
    ]
    edited = ok(operation(a, f, changes, base=2))
    assert edited["view"]["board"]["shapes"][-1]["id"] == "F1"
    assert {v["target"] for v in edited["changes"]} == {"F1", "F2", "F5"}
    assert ok(a.post(path(f) + "/restore", json={"base": 3, "rev": 2}))["rev"] == 4
    assert a.get(path(f) + "/download?rev=4").content == raw
    assert (
        ok(operation(a, f, [{"op": "clear", "target": "BOARD", "value": None}], base=4))["view"]["board"][
            "shapes"
        ]
        == []
    )


def test_file_rights_project_inheritance_draft_and_export_revoke():
    a = start()
    uid, b = account(a)
    project = ok(a.post("/api/items", json={"kind": "project", "name": "Werkstatt", "local": True}))
    f = blank(a, project=project["id"])
    shape = draw(drawing()[0])

    def rights(actions):
        with db(True) as c:
            grant(c, resource(c, project["id"]), "user", uid, actions)

    assert b.get(path(f) + "/view").status_code == 404
    rights(["view"])
    assert ok(b.get(path(f) + "/view"))["view"]["type"] == "board"
    assert operation(b, f, [shape]).status_code == 404
    assert b.get(path(f) + "/download?format=svg").status_code == 404
    rights(["edit", "download"])
    assert ok(operation(b, f, [shape]))["rev"] == 2
    assert b.get(path(f) + "/download?format=svg").status_code == 200
    rights([])
    assert b.get(path(f) + "/view?rev=1").status_code == 404
    assert b.get(path(f) + "/download?format=svg&rev=2").status_code == 404
    assert operation(b, f, [shape], base=2).status_code == 404


def test_board_validation_blocks_unexpected_attributes_commands_and_invalid_geometry():
    a = start()
    shape = drawing()[0]
    for patch in [
        {"kind": "image"},
        {"url": "not allowed"},
        {"color": "url(unknown)"},
        {"foo": "x"},
        {"fill": 1},
        {"x": -4},
        {"width": True},
        {"width": 100},
        {"x": 360},
        {"y2": 1000},
        {"id": "not-an-id"},
        {"id": "F0"},
    ]:
        data = encode({**board.DOCUMENT, "shapes": [{**shape, **patch}]}).encode()
        assert upload(a, data, "board").status_code == 422
    assert upload(a, b'{"version":1,"version":1}', "board").status_code == 422
    assert upload(a, b"<svg/>", "board").status_code == 422
    assert upload(a, b"x" * (board.MAX_BYTES + 1), "board").status_code == 413
    with pytest.raises(HTTPException):
        board.pack([shape, shape])
    with pytest.raises(HTTPException):
        board.pack([{**drawing()[5], "points": [[1, 2]] * 2049}])
    with pytest.raises(HTTPException):
        board.pack([{**drawing()[5], "points": [[1, 2]] * 2000, "id": "F" + str(n + 1)} for n in range(19)])
    with pytest.raises(HTTPException):
        board.pack([{**drawing()[1], "text": "1\n" * 9}])
    assert not board.load(board.new_board())["shapes"]
    f = blank(a)
    assert operation(a, f, [{"op": "draw", "target": "F2", "value": shape}]).status_code == 422
    assert operation(a, f, [{"op": "web", "target": "F2", "value": None}]).status_code == 422
    assert operation(a, f, [{"target": "BOARD", "value": "forbidden"}]).status_code == 422
    assert operation(a, f, [{"op": "erase", "target": "F9", "value": None}]).status_code == 409
    assert ok(a.get(path(f) + "/view"))["rev"] == 1


@pytest.mark.parametrize(
    ("ext", "raw", "count"), [("obj", sample_obj(), 12), ("stl", text_stl(), 1), ("stl", wheel(), 576)]
)
def test_mesh_accurate_bounded_geometry_and_view_only_permissions(ext, raw, count):
    a = start()
    f = ok(upload(a, raw, ext))
    view = ok(a.get(path(f) + "/view"))["view"]
    assert view["readonly"] and view["type"] == "mesh"
    geo = view["mesh"]
    assert geo["triangles"] == count
    coords = base64.b64decode(geo["positions"], validate=True)
    assert len(coords) == count * 36 and max(abs(n) for (n,) in struct.iter_unpack("<f", coords)) <= 1
    if ext == "obj":
        assert geo["size"] == [40, 30, 20] and geo["area"] == 5200
    assert a.get(path(f) + "/download").content == raw
    assert operation(a, f, [{"target": "3D", "value": "unexpected"}]).status_code == 403
    uid, b = account(a)
    assert b.get(path(f) + "/view").status_code == 404
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["view"])
    assert ok(b.get(path(f) + "/view"))["view"]["mesh"]["triangles"] == count
    assert b.get(path(f) + "/download").status_code == 404


def test_mesh_strict_static_only_and_budgets():
    obj = sample_obj()
    a = start()
    for line in [
        b"mtllib example.mtl",
        b"usemtl material",
        b"call other.obj",
        b"v inf 0 0",
        b"v nan 0 1",
        b"v 1e15 0 1",
        b"f 0 1 2",
        b"f 1 2 9",
        b"f 1//1 2//1 3//1",
        b"f 1 2 3 4 5",
        b"f 1 3 2 4",
    ]:
        assert upload(a, obj + line, "obj").status_code == 422
    bad = binary_stl([((0, 0, 0), (1, 0, 0), (0, math.nan, 0))])
    for data in [bad, wheel()[:-1], text_stl().replace(b"endloop", b""), b"solid\nendsolid", b""]:
        assert upload(a, data, "stl").status_code in (413, 422)
    assert upload(a, b"g " + b"x" * 4097, "obj").status_code == 413
    assert upload(a, b" " * (mesh.MAX_BYTES + 1), "obj").status_code == 413
    too_many = bytes(80) + struct.pack("<I", mesh.MAX_FACES + 1) + bytes((mesh.MAX_FACES + 1) * 50)
    assert upload(a, too_many, "stl").status_code == 413
    with db() as c:
        assert not c.one("SELECT 1 FROM versions")


def test_obj_texture_and_normal_numbers_are_indices_only():
    data = b"v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvn 0 0 1\nf 1/1/1 2/1/1 3/1/1\n"
    assert mesh.render_mesh(data, "obj")["mesh"]["triangles"] == 1
    ignored = mesh.render_mesh(data + b"f 1 1 1\n", "obj")
    assert ignored["warnings"] and ignored["mesh"]["triangles"] == 1


def test_precision_at_large_origin_and_no_active_uploads():
    origin = 9_000_000.0
    end = origin + 11 * math.ulp(origin)
    obj = f"v {origin} {origin} 0\nv {end} {origin} 0\nv {origin} {end} 0\nf 1 2 3\n".encode()
    view = mesh.render_mesh(obj, "obj")
    points = struct.unpack("<9f", base64.b64decode(view["mesh"]["positions"]))
    assert points == (-1.0, -1.0, 0, 1.0, -1.0, 0, -1.0, 1.0, 0)
    a = start()
    assert upload(a, b"<svg/>", "svg").status_code == 415
    for data in (b"<svg/>", b"<html/>", b"call other.obj"):
        assert upload(a, data, "obj").status_code == 422
    svg = ET.fromstring(board.export_svg(board.new_board("<g> & <script>")))
    assert svg.find("{*}text").text == "<g> & <script>" and not svg.findall("{*}script")

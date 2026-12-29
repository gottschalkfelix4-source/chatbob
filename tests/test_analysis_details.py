"""Checked chart provenance, exclusion pagination and independent source rights."""

from server import analysis
from server.db import db
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_analysis import result, src, upload


def detail(a, plan, summary, **opts):
    return a.post("/api/analysis/details", json={"plan": plan, "signature": summary["signature"], **opts})


def test_drill_join_typed_measure_order_blank_group_and_original_location():
    a = start()
    first = upload(
        a, "Ort;Produkt;Menge\nNord;a;2\nNord;b;0\nNord;c;1\n;a;3\n(leer);b;1\nNord;a;X\nSumme;;7\n"
    )
    second = upload(a, "Artikel;Preis\nb;10\na;12,5\n", "Preise.csv")
    plan = {
        "source": src(first),
        "join": {"source": src(second), "left": "B", "right": "A", "how": "inner"},
        "calculation": {"left": "C", "op": "*", "right": "R.B", "label": "Gesamtwert"},
        "metric": "result",
        "group": "A",
        "aggregate": "sum",
        "order": "desc",
    }
    summary = result(a, plan)
    assert [g["value"] for g in summary["groups"]] == [37.5, 25, 10]
    assert len({g["label"] for g in summary["groups"]}) == 3
    assert summary["counts"]["used"] == 4
    drill = ok(detail(a, plan, summary, point=1))
    assert [(r["row"], r["right"], r["measure"]) for r in drill["rows"]] == [(2, 3, 25), (3, 2, 0)]
    assert drill["rows"][0]["values"][-1] == "25"
    assert ok(detail(a, plan, summary, point=0))["rows"][0]["row"] == 5
    assert ok(detail(a, plan, summary, point=2))["rows"][0]["row"] == 6
    excluded = ok(detail(a, plan, summary))
    assert [(r["row"], r["reason"], r["column"], r["right"]) for r in excluded["rows"]] == [
        (4, "join", "B", None),
        (7, "invalid", "result", 3),
        (8, "totals", "A", None),
    ]
    assert ok(detail(a, plan, summary, reason="invalid"))["rows"][0]["values"][2] == "X"
    assert detail(a, plan, summary, point=3).status_code == 422
    assert detail(a, plan, summary, point=1, reason="join").status_code == 422
    assert detail(a, plan, summary, reason="unknown").status_code == 422
    assert detail(a, plan, summary, point=True).status_code == 422


def test_all_exclusions_and_invocations_page_without_affecting_aggregates():
    a = start()
    source = upload(a, "Ort;Wert\n" + "\n".join(f"West;{n}" for n in range(120)) + "\nWest;x\n")
    plan = {
        "source": src(source),
        "group": "A",
        "aggregate": "avg",
        "metric": "B",
        "filters": [{"column": "B", "op": "gt", "value": "55"}],
    }
    summary = result(a, plan)
    assert len(summary["excluded"]) == 30 and summary["counts"]["excluded"] == 57
    last = ok(detail(a, plan, summary, reason="filtered", offset=50))
    assert last["count"] == 57 and len(last["rows"]) == 7 and last["rows"][-1]["row"] == 122
    assert all(r["column"] == "B" for r in last["rows"])
    later = ok(detail(a, plan, summary, point=0, offset=50))
    assert later["count"] == 64 and [r["measure"] for r in later["rows"]] == list(range(106, 120))
    assert result(a, plan)["signature"] == summary["signature"]
    assert detail(a, {**plan, "aggregate": "median"}, summary, point=0).status_code == 409
    assert detail(a, plan, summary, point=0, offset=-1).status_code == 422
    with db(True) as c:
        c.run("UPDATE resources SET rev=rev+1 WHERE id=?", source["id"])
    assert detail(a, plan, summary, point=0).status_code == 409


def test_detail_rechecks_permission_before_return(monkeypatch):
    a = start()
    uid, b = account(a)
    item = upload(a, "Ort;Wert\nNord;14\n")
    plan = {"source": src(item), "metric": "B", "aggregate": "sum"}
    with db(True) as c:
        grant(c, resource(c, item["id"]), "user", uid, ["use"])
    summary = result(b, plan)
    # grant() includes view with use, but never implies a downloadable copy.
    assert summary["files"][0]["canView"] and not summary["files"][0]["canSave"]
    assert detail(a, plan, summary, point=0).status_code == 409
    assert ok(detail(b, plan, summary, point=0))["count"] == 1
    original = analysis.sample_row

    def revoked(*args):
        with db(True) as c:
            grant(c, resource(c, item["id"]), "user", uid, [])
        return original(*args)

    monkeypatch.setattr(analysis, "sample_row", revoked)
    assert detail(b, plan, summary, point=0).status_code == 404
    assert detail(b, plan, summary).status_code == 404

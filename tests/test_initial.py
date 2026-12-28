from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.chart import BarChart, Reference

from server.db import db, now
from server.policy import allowed, grant, listing, make, principal


def test_T04_T05_policy():
    with db(True) as c:
        for uid in ["a", "b", "admin"]:
            c.run(
                "INSERT INTO accounts(id,email,name,password,role,state,created) VALUES(?,?,?,?,?,'active',?)",
                uid,
                uid,
                uid,
                "x",
                "admin" if uid == "admin" else "user",
                now(),
            )
        a, b, admin = (principal(c, x) for x in ["a", "b", "admin"])
        f = make(c, a, "file", "Private.xlsx")
        assert not allowed(c, b, f) and not allowed(c, admin, f)
        grant(c, f, "user", "b", ["view"])
        assert allowed(c, b, f) and not allowed(c, b, f, "edit")
        grant(c, f, "user", "b", [])
        assert not list(listing(c, b, "file"))


def test_office_round_trip():
    book = Workbook()
    tab = book.active
    tab.title = "Planung"
    tab.append(["Posten", "Menge", "Preis", "Betrag"])
    tab.append(["Speicher", 4, 150, "=B2*C2"])
    chart = BarChart()
    chart.add_data(Reference(tab, min_col=4, min_row=1, max_row=2), titles_from_data=True)
    tab.add_chart(chart, "F2")
    stream = BytesIO()
    book.save(stream)
    b = load_workbook(stream)
    b.active["C2"] = 165
    edited = BytesIO()
    b.save(edited)
    t = load_workbook(edited).active
    assert t["D2"].value == "=B2*C2" and t["C2"].value == 165 and len(t._charts) == 1

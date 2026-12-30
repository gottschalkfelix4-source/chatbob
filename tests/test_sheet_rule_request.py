"""T11 and T13. A single conditional format is a bounded, reviewable proposal."""

from io import BytesIO

import openpyxl
import pytest
from fastapi import HTTPException

from server.office_followup import requested_design, with_design

from .helpers import account, ok, provider, start
from .test_documents import change, get, upload
from .test_excel_followup import context
from .test_office_followup import proposed, submit

ANCHOR = "Planung!D2:D4"
REQUEST = "Hebe im markierten Bereich Werte über 625,50 € grün hervor."
RULE = {"comparison": ">", "threshold": "625.5", "tone": "green"}
OP = {"op": "conditional", "target": ANCHOR, "value": "625.5", "comparison": ">", "tone": "green"}


@pytest.mark.parametrize(
    "text,comparison,value,color",
    [
        (REQUEST, ">", "625.5", "green"),
        ("Hebe Werte über sechshundertfünfundzwanzig Euro grün hervor.", ">", "625", "green"),
        ("Färbe Werte unter sechs hundert fünfzig rot.", "<", "650", "red"),
        ("Markiere Werte unter zwanzig Komma null fünf Prozent blau.", "<", "0.2005", "blue"),
        ("Highlight values above six hundred and twenty-five in green.", ">", "625", "green"),
        ("Färbe D2:D4 >= 1.000 rot", ">=", "1000", "red"),
        ("Färbe D2:D4 unter 1.234,56 Euro rot.", "<", "1234.56", "red"),
        ("Hebe ab 20 Prozent im markierten Bereich blau hervor", ">=", "0.2", "blue"),
        ("Markiere Werte unter -12,5 in Orange", "<", "-12.5", "orange"),
        ("Markiere alle Werte über sechshundert Euro grün", ">", "600", "green"),
        ("Färbe die Auswahl bei Werten höchstens 0 rot.", "<=", "0", "red"),
        ("Markiere Werte kleiner gleich 7 blau.", "<=", "7", "blue"),
        ("Markiere Beträge größer gleich 5 % grün.", ">=", "0.05", "green"),
        ("Färbe Preise größer als oder gleich 100 Euro orange.", ">=", "100", "orange"),
        ("Faerbe Werte ueber 1.500 gruen.", ">", "1500", "green"),
        ("Mach Werte kleiner als 100 blau.", "<", "100", "blue"),
        ("Make values above 2,500 green.", ">", "2500", "green"),
        ("Highlight selected values greater than 750 in green.", ">", "750", "green"),
        ("Highlight cells with values not equal to 0 in orange.", "<>", "0", "orange"),
        ("Highlight values below six hundred", "<", "600", None),
        ("Highlight D2:D4 >= 1,234.56", ">=", "1234.56", None),
        ("Format cells = 50% in blue", "=", "0.5", "blue"),
    ],
)
def test_canonical_proposal(text, comparison, value, color):
    design = requested_design(text, "xlsx", None, ANCHOR)
    rule = {"comparison": comparison, "threshold": value}
    if color:
        rule.update(tone=color)
    assert design == {"scope": ANCHOR, "condition": rule, "only": True}
    op = with_design({**rule, "tone": color or "red"}, [], design)
    assert op == [dict(OP, comparison=comparison, value=value, tone=color or "red")]


@pytest.mark.parametrize(
    "prompt,scope",
    [
        (REQUEST, ""),
        (REQUEST, "Planung!Diagramm 1"),
        ("Färbe D3:D6 unter 100 rot", ANCHOR),
        ("Färbe Bericht!D2:D4 unter 100 rot", ANCHOR),
        ("Färbe nur Preise unter 70 rot und über 100 blau.", ANCHOR),
        ("Färbe Preise über 100 oder 200 rot.", ANCHOR),
        ("Färbe Preise über 100 nicht rot.", ANCHOR),
        ("Färbe bei über 100 die Zellen gelb.", ANCHOR),
        ("Färbe bei über 100 die Zellen rot und grün.", ANCHOR),
        ("Färbe bei über sechshundert fünfzigtausend rot.", ANCHOR),
        ("Färbe über 1,2.3 rot.", ANCHOR),
        ("Färbe über 1,5 Millionen rot.", ANCHOR),
        ("Färbe über 625 Euro fünfzig rot.", ANCHOR),
        ("Färbe über 100k rot.", ANCHOR),
        ("Färbe über 100 k grün.", ANCHOR),
        ("Markiere Werte über 100 Tsd. blau.", ANCHOR),
        ("Färbe über 100 Mrd. rot.", ANCHOR),
        ("Färbe über 7‰ rot.", ANCHOR),
        ("Highlight values above 20 billion in red.", ANCHOR),
        ("Highlight values above 5.5M in green.", ANCHOR),
        ("Färbe über 1234567890123456 blau.", ANCHOR),
        ("Bedingte Formatierung für die Auswahl", ANCHOR),
    ],
)
def test_no_fallback_to_static_paint_or_arbitrary_model_changes(prompt, scope):
    with pytest.raises(HTTPException) as error:
        requested_design(prompt, "xlsx", None, scope)
    assert error.value.status_code == 422


@pytest.mark.parametrize(
    "reply",
    [
        dict(RULE, tone="red"),
        dict(RULE, threshold=625.55),
        dict(RULE, threshold=True),
        dict(RULE, threshold="=B3"),
        dict(RULE, target="Planung!C2"),
        dict(RULE, comparison=">="),
        dict(RULE, rule={}),
        {"theme": "blue"},
        {"changes": [OP]},
        None,
    ],
)
def test_model_cannot_redirect_a_rule(reply):
    with pytest.raises(HTTPException) as error:
        with_design(reply, [], requested_design(REQUEST, "xlsx", None, ANCHOR))
    assert error.value.status_code == 422


@pytest.mark.parametrize(
    "prompt",
    [
        "Mach ein Diagramm über die Ausgaben.",
        "Mach die Tabelle gleich schöner.",
        "Mach die markierte Zeile genau so wie die andere.",
        "Make a chart over the entire period.",
    ],
)
def test_unrelated_comparisons_are_not_conditions(prompt):
    assert "condition" not in (requested_design(prompt, "xlsx", None, ANCHOR) or {})


def test_service_and_review_bind_selection_threshold_formula_and_original(monkeypatch):
    with start() as api:
        _, other = account(api)
        _, model = provider(api, "http://127.0.0.1:18581")
        f = upload(api, "Kosten.xlsx")
        initial = get(api, f)
        ctx = context(api, f, REQUEST, ANCHOR)
        assert ctx["design"]["condition"] == RULE
        assert ctx["context"][-1]["count"] == 0
        assert (
            "Server" not in ctx["messages"][-1]["content"] and "B3*C3" not in ctx["messages"][-1]["content"]
        )
        assert '{"comparison"' in ctx["messages"][0]["content"]
        draft = proposed(api, submit(api, model, f, REQUEST, RULE, monkeypatch, anchor=ANCHOR))
        assert draft["changes"] == [OP]
        assert other.get("/api/edits/" + draft["id"]).status_code == 404
        before = ok(change(api, f, [OP], act="preview"))
        assert before["changes"] == [
            {
                "target": ANCHOR,
                "before": "conditional",
                "value": "625.5",
                "direct": True,
                "condition": {"was": None, "next": RULE},
            }
        ]
        for op in [
            dict(OP, target="Planung!C3"),
            dict(OP, value="42"),
            dict(OP, tone="blue"),
            dict(OP, comparison="<"),
            dict(OP, rule={}),
            dict(OP, op="set"),
        ]:
            assert change(api, f, [op], proposal=draft["id"], decision=True).status_code == 422
        assert change(api, f, [OP], proposal=draft["id"]).status_code == 428
        assert get(api, f) == initial
        saved = ok(change(api, f, [OP], proposal=draft["id"], decision=True))
        assert saved["rev"] == 2 and "officeTheme" not in saved["file"]["meta"]
        assert change(api, f, [OP], proposal=draft["id"], decision=True).status_code == 409
        assert get(api, f, 1) == initial
        current = openpyxl.load_workbook(BytesIO(get(api, f)))
        assert current.active["D3"].value == "=B3*C3"
        assert current.active.conditional_formatting["D2:D4"][0].formula == ["AND(ISNUMBER(D2),D2>625.5)"]
        assert not current["Bericht"].conditional_formatting
        assert change(api, f, [OP], base=2, act="preview").status_code == 422
        later = ok(change(api, f, [{"target": "Planung!C3", "value": 165}], base=2))
        assert later["view"]["sheets"][0]["cells"]["D3"]["conditional"]["fill"] == "D6EFDF"

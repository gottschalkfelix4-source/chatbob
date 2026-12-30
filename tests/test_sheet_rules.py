"""T11 and T13. The highlighted display is derived from the exported sheet."""

from io import BytesIO

import openpyxl
import pytest
from fastapi import HTTPException
from openpyxl.formatting.rule import CellIsRule, FormulaRule
from openpyxl.styles import PatternFill

from server.office import binary
from server.office_checks import verify_cells
from server.sheets import edit_book, render_book

from .helpers import account, ok, start
from .test_documents import change, get, upload

OP = {"op": "conditional", "target": "Planung!D2:D4", "value": "625.50", "comparison": ">", "tone": "green"}


def prior(view):
    entry = view["sheets"][0]["conditions"][0]
    return {k: v for k, v in entry.items() if k not in ("unknown", "matches")}


def test_T11_threshold_follows_the_calculated_result_and_reopens_in_native_xlsx():
    with start() as a:
        f = upload(a, "Kosten.xlsx")
        _, b = account(a)
        assert change(b, f, [OP]).status_code in (403, 404)
        initial = get(a, f)
        preview = ok(change(a, f, [OP], act="preview"))
        assert initial == get(a, f)
        assert len(preview["changes"]) == 1
        assert preview["changes"][0]["condition"]["next"] == {
            "comparison": ">",
            "threshold": "625.50",
            "tone": "green",
        }
        selected = preview["view"]["sheets"][0]
        assert selected["conditions"][0]["matches"] == 1
        assert selected["cells"]["D2"]["conditional"]["fill"] == "D6EFDF"
        assert "conditional" not in selected["cells"]["D3"]
        saved = ok(change(a, f, [OP]))
        assert saved["view"]["sheets"] == preview["view"]["sheets"]
        changed = ok(change(a, f, [{"target": "Planung!C3", "value": 165}], base=2))
        sheet = changed["view"]["sheets"][0]
        assert sheet["conditions"][0]["matches"] == 2
        assert (
            sheet["cells"]["D3"]["value"] == 660 and sheet["cells"]["D3"]["conditional"]["ink"] == "145440"
        )
        assert sheet["cells"]["D3"]["format"] == selected["cells"]["D3"]["format"]
        raw = get(a, f)
        after = openpyxl.load_workbook(BytesIO(raw))
        assert after["Planung"]["D3"].value == "=B3*C3"
        native = after["Planung"].conditional_formatting["D2:D4"][0]
        assert native.formula == ["AND(ISNUMBER(D2),D2>625.5)"]
        assert native.dxf.fill.fgColor.rgb == "FFD6EFDF" and native.dxf.font.color.rgb == "FF145440"
        assert openpyxl.load_workbook(BytesIO(raw), data_only=True)["Bericht"]["B1"].value == 3360
        assert render_book(raw)["sheets"][0]["conditions"] == sheet["conditions"]
        rule = prior(changed["view"])
        update = dict(OP, rule=rule, comparison="<=", value="500", tone="blue")
        modified = ok(change(a, f, [update], base=3))
        assert modified["view"]["sheets"][0]["cells"]["D4"]["conditional"]["fill"] == "D9E8FA"
        assert modified["view"]["sheets"][0]["conditions"][0]["matches"] == 1
        remove = {"target": OP["target"], "op": "removeConditional", "value": "", "rule": rule}
        assert change(a, f, [remove], base=3).status_code == 409
        assert change(a, f, [remove], base=4).status_code == 409
        current = ok(change(a, f, [dict(remove, rule=prior(modified["view"]))], base=4))
        assert "conditions" not in current["view"]["sheets"][0]
        assert not openpyxl.load_workbook(BytesIO(get(a, f))).active.conditional_formatting
        assert get(a, f, 1) == initial and get(a, f, 3) == raw


@pytest.mark.parametrize("op,count", [(">", 1), ("<", 1), ("=", 1), ("<>", 2), (">=", 2), ("<=", 2)])
def test_comparison_operators_use_only_current_numeric_results(op, count):
    b = openpyxl.Workbook()
    for i, value in enumerate([-1.5, 0, 1.5, None, "Text", False, "=UNSUPPORTED(9)"], 1):
        b.active["B" + str(i)] = value
    saved = edit_book(binary(b), [dict(OP, comparison=op, target="Sheet!B1:B7", value="0")])
    tab = render_book(saved)["sheets"][0]
    assert tab["conditions"][0]["matches"] == count and tab["conditions"][0]["unknown"] == 1
    assert all("conditional" not in tab["cells"].get("B" + str(i), {}) for i in range(4, 8))


def test_unrecognized_rules_are_preserved_and_simple_ones_move_with_rows():
    b = openpyxl.Workbook()
    b.active["A1"] = 1
    fill = PatternFill("solid", fgColor="FCDABC")
    b.active.conditional_formatting.add(
        "A1:A5", CellIsRule(operator="greaterThan", formula=["0.1"], fill=fill)
    )
    b.active.conditional_formatting.add("F1:F5", FormulaRule(formula=["NOT(ISBLANK(F1))"], fill=fill))
    original = binary(b)
    result = render_book(original)
    assert result["sheets"][0]["conditions"][0]["legacy"]
    assert result["sheets"][0]["cells"]["A1"]["conditional"]["fill"] == "FCDABC"
    assert any("bedingte" in w for w in result["warnings"])
    for target in ["Sheet!A3:B4", "Sheet!F4:F8"]:
        with pytest.raises(HTTPException):
            edit_book(original, [dict(OP, target=target)])
    other = edit_book(original, [dict(OP, target="Sheet!D2:D4")])
    assert openpyxl.load_workbook(BytesIO(other)).active.conditional_formatting["F1:F5"][0].formula == [
        "NOT(ISBLANK(F1))"
    ]
    del b.active.conditional_formatting["F1:F5"]
    b.active["D2"] = 650
    saved = edit_book(
        binary(b), [dict(OP, target="Sheet!D2:D4"), {"op": "addRow", "target": "Sheet!A2", "value": True}]
    )
    rule = openpyxl.load_workbook(BytesIO(saved)).active.conditional_formatting["D3:D5"][0]
    assert rule.formula == ["AND(ISNUMBER(D3),D3>625.5)"]
    assert render_book(saved)["sheets"][0]["cells"]["D3"]["conditional"]["fill"] == "D6EFDF"


@pytest.mark.parametrize(
    "change",
    [
        {"value": "=1+2"},
        {"value": "nan"},
        {"value": "inf"},
        {"value": True},
        {"value": []},
        {"value": "1e8"},
        {"value": "1.234567890123456"},
        {"comparison": "=1+"},
        {"tone": "ABCDEF"},
        {"op": "removeConditional", "rule": {}},
        {"rule": {"range": "C1"}},
    ],
)
def test_untrusted_or_stale_conditions_are_never_written(change):
    with pytest.raises(HTTPException):
        edit_book(binary(openpyxl.Workbook()), [dict(OP, target="Sheet!A1", **change)])


def test_native_reread_detects_an_altered_rule_with_same_range_and_count():
    raw = edit_book(binary(openpyxl.Workbook()), [dict(OP, target="Sheet!A1")])
    before, after = [openpyxl.load_workbook(BytesIO(raw)) for _ in range(2)]
    after.active.conditional_formatting["A1"][0].formula = ["AND(ISNUMBER(A1),A1>6)"]
    with pytest.raises(HTTPException):
        verify_cells(before, after)

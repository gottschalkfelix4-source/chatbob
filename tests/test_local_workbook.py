"""Rehearse the opt-in local Office check against a deterministic protocol fixture."""

import os
import subprocess
import sys

import pytest

from .gateway import gateway
from .local_workbook import check_explanation


@pytest.mark.parametrize(
    "answer",
    [
        "Vier Stück zu 165 statt 150 Euro kosten zusammen 60 Euro mehr.",
        "Die vier Stück kosten jeweils 165 €, die beiden Einzelpreise betragen 150 € und 165 €, was insgesamt 60 € mehr ergibt.",
        "Bei 4 Stück steigt der Preis von 150,00 € auf 165,00 €, insgesamt um 60,00 €.",
        "Bei 4 Stück steigt der Preis von 150 € um 10 % auf 165 €, insgesamt um 60 €.",
    ],
)
def test_price_roles_in_one_sentence(answer):
    check_explanation(answer)


@pytest.mark.parametrize(
    "answer",
    [
        "Vier Stück kosten 1200 € und 150 €, also 4 × (165 € − 150 €) = 60 €.",
        "Die vier Stück kosten jeweils 150 €, die beiden Einzelpreise betragen 4 und 150 €, wodurch 4 × (165 € − 150 €) = 60 € mehr entsteht.",
        "Von 165,00 € auf 150,00 € sind es bei vier Stück 60 € mehr.",
        "Vier Stück zu 150 statt 165 Euro kosten 60 Euro mehr.",
        "Vier Stück zu 165 statt 150 Euro kosten 60 Euro weniger.",
        "Vier Stück kosten 60 € mehr. Statt 150 € sind es 165 €.",
        "Vier Stück zu 165 statt 150 Euro kosten 60,50 Euro mehr.",
        "Mit 4 Einheiten steigt der Preis von 150 € um 10 € auf 165 €, zusammen um 60 €.",
        "Von 150 € auf 165 € sind es bei 4 Stück 60 € mehr, weil die Gesamtmenge verändert wird.",
    ],
)
def test_price_explanation_must_not_pass_on_number_substrings(answer):
    with pytest.raises(AssertionError):
        check_explanation(answer)


def test_synthetic_office_rehearsal_uses_only_disposable_data(tmp_path):
    protected = tmp_path / "existing"
    protected.mkdir()
    with gateway() as model:
        result = subprocess.run(
            [
                sys.executable,
                "-X",
                "utf8",
                "-m",
                "tests.local_workbook",
                "--port",
                str(model.server_port),
                "--model",
                "team/chat-35b",
                "--timeout",
                "60",
                "--show-answer",
            ],
            env={**os.environ, "CHATBOB_DATA": str(protected), "CHATBOB_MASTER_KEY": "not-a-key"},
            capture_output=True,
            encoding="utf-8",
            timeout=60,
            check=False,
        )
        assert result.returncode == 0, result.stderr[-1500:]
        assert "Schwellenregel geprüft" in result.stdout
        assert "3/3 · Regel in D2:D4" in result.stdout
        assert "Vier Stück zu 165 statt 150 Euro" in result.stdout
        assert model.calls == 3 and model.peak == 1
        assert "von 150 € auf 165 €" in model.price_question
        assert "old and the new unit price and the unchanged quantity" in model.price_instruction
        assert "4 Einheiten desselben Postens" in model.price_question
        assert "1200" not in model.price_question and "Netzwerk" not in model.price_question
        assert "Planung!C2" not in model.price_question and "Kosten.xlsx" not in model.price_question
        assert not list(protected.iterdir())

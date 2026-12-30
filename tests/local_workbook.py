"""Opt-in Office rehearsal with an already running local chat model on loopback."""

import argparse
import os
import re
import time
from decimal import Decimal
from io import BytesIO
from tempfile import TemporaryDirectory

from openpyxl import load_workbook


def check_explanation(text: str):
    """Reject conflicting prices, swapped operands and row lists in this one-sentence fixture."""
    body = text.strip().replace("*", "")
    assert len(body) <= 460 and not re.search(r"[.!?]\s+\S", body), "Ein einzelner Satz erwartet."
    assert re.search(r"\b(?:vier|4)\b", body, re.IGNORECASE), "Mengenangabe fehlt."
    # 10% is correct for this fixture. 10 euros would be an invented amount.
    amounts = re.sub(r"\b10(?:[.,]0+)?\s*(?:%|Prozent\b)", "", body, flags=re.IGNORECASE)
    values = [
        Decimal(n.replace(",", ".")) for n in re.findall(r"(?<![\w.,])\d+(?:[.,]\d+)?(?!\w)", amounts)
    ]
    assert {150, 165, 60} <= set(values), "Preise oder Differenz fehlen."
    assert set(values) <= {4, 15, 60, 150, 165, 600, 660, 3300, 3360}, "Fremde Zahlen in der Erklärung."
    simplified = re.sub(r"(?<=\d)[.,]0+\b", "", body.casefold())
    assert not re.search(
        r"\b(?:4|vier)\s*(?:€|euro\b)|(?:einzel)?preise\w*\s+(?:sind|betragen)\s+(?:4|vier)\b",
        simplified,
    ), "Stückzahl als Preis genannt."
    # Ordering matters for an explicit transition. A sentence may also name
    # today's price first and then give both prices in chronological order.
    assert not re.search(
        r"\b165\s*(?:€|euro)?\s*(?:auf|→|bis)\s*150\b|"
        r"\b150\s*(?:€|euro)?\s*(?:statt|anstatt|[−–-])\s*165\b",
        simplified,
    ), "Reihenfolge der Preise prüfen."
    assert not re.search(r"\b(?:weniger|gesunken|gesenkt|gespart|günstiger)\b", body, re.IGNORECASE)
    assert not re.search(
        r"\b(?:gesamtmenge|menge|stückzahl)\s+(?:(?:sich|hat|wird|wurde|ist)\s+){0,2}"
        r"(?:steigt|sinkt|wächst|wuchs|stieg|gestiegen|verändert|geändert|erhöht|reduziert)\b",
        simplified,
    ), "Die Stückzahl bleibt im zweiten Stand unverändert."


def rehearse(port: int, model: str, timeout: int = 600, show_answer: bool = False):
    """Use a fresh application DB. Do not bind a server or read a user's files."""
    if not __debug__:
        raise RuntimeError("Die Prüfung benötigt aktivierte Python-Assertions.")
    if not 1 <= port <= 65535 or not model.strip():
        raise ValueError("Port und Modell-ID prüfen.")
    if not 2 <= timeout <= 1800:
        raise ValueError("Je Auftrag 2 bis 1.800 Sekunden vorsehen.")
    from server.sheets import new_book

    from .helpers import ok, provider, start
    from .test_chat import question
    from .test_documents import change, get

    with start() as api:
        _, mid = provider(
            api,
            f"http://127.0.0.1:{port}/v1",
            exact=model,
            manual={"context": 8192, "output": 1024},
            timeout=timeout,
            idle=min(180, timeout),
        )
        original = new_book(True)
        book = ok(api.post("/api/files", files={"file": ("Kosten.xlsx", original)}))
        timings = []

        def send(text, **options):
            request = question(mid, text, **options)
            plan = ok(api.post("/api/plan", json=request))
            assert not plan["consent"], "Unerwartete Weiterleitung. Prüfung abgebrochen."
            label = ("Preis in C3", "Rückfrage zur Summe", "Regel in D2:D4")[len(timings)]
            print(f"{len(timings) + 1}/3 · {label}", flush=True)
            job = ok(api.post("/api/send", json=request))
            (mid_answer,) = job["answers"]
            start_time = time.monotonic()
            next_log = 30
            while True:
                messages = ok(api.get("/api/chats/" + job["chat"]))["messages"]
                answer = next(r for r in messages if r["id"] == mid_answer)
                if answer["state"] not in ("waiting", "running"):
                    break
                elapsed = time.monotonic() - start_time
                if elapsed >= timeout + 10:
                    ok(api.post("/api/messages/" + mid_answer + "/stop"))
                    raise TimeoutError(f"{label} nach {int(elapsed)} s abgebrochen.")
                if elapsed >= next_log:
                    print(
                        f"{label} · {int(elapsed)} s · {len(answer['text'])} Zeichen empfangen", flush=True
                    )
                    next_log += 30
                time.sleep(0.5)
            meta = answer["meta"]
            print(f"{label} · {answer['state']} · {meta['duration']} ms", flush=True)
            assert answer["state"] == "done", f"{label} ohne Abschluss. Zeitlimit und Modell prüfen."
            timings.append(answer["meta"]["duration"])
            return answer

        def edit(text, rev, anchor, operation):
            answer = send(text, edit=True, files=[{"id": book["id"], "rev": rev, "anchor": anchor}])
            eid = answer["meta"]["proposal"]
            draft = ok(api.get("/api/edits/" + eid))
            assert draft["changes"] == [operation], "Abweichender Entwurf. Keine Freigabe."
            saved = ok(change(api, book, [operation], base=rev, proposal=eid, decision=True))
            assert saved["rev"] == rev + 1
            return answer

        price = edit(
            "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
            1,
            "Planung!C3",
            {"target": "Planung!C3", "before": 150, "value": 165},
        )
        assert price["meta"]["context"][0]["count"] == 1
        why = send(
            "Warum sind es genau 60 Euro mehr? Nenne die vier Stück und die beiden Einzelpreise in einem Satz.",
            chat=price["chat"],
            parent=price["id"],
        )
        proof = why["meta"]["context"][0]["difference"]
        assert proof["target"] == "Planung!C3" and proof["factor"] == "Planung!B3"
        if show_answer:
            print("Antwort:", "".join(c if c.isprintable() else " " for c in why["text"])[:1500])
        assert float(proof["difference"]) == 60
        assert why["meta"]["context"][0]["count"] == 4 and proof["equation"]
        check_explanation(why["text"])
        ok(change(api, book, [{"target": "Planung!B3", "before": 4, "value": 5}], base=2))
        condition = edit(
            "Hebe im markierten Bereich Werte über 625,50 € grün hervor.",
            3,
            "Planung!D2:D4",
            {
                "op": "conditional",
                "target": "Planung!D2:D4",
                "comparison": ">",
                "value": "625.5",
                "tone": "green",
            },
        )
        assert condition["meta"]["context"][0]["count"] == 0
        assert get(api, book, 1) == original
        for rev, total in ((2, 3360), (3, 3525), (4, 3525)):
            raw = get(api, book, rev)
            calc = load_workbook(BytesIO(raw), data_only=True)
            assert calc["Planung"]["D5"].value == calc["Bericht"]["B1"].value == total
            sheet = load_workbook(BytesIO(raw))["Planung"]
            assert sheet["D3"].value == "=B3*C3" and len(sheet._charts) == 1
            if rev == 4:
                assert sheet.conditional_formatting["D2:D4"][0].formula == ["AND(ISNUMBER(D2),D2>625.5)"]
            else:
                assert not sheet.conditional_formatting
        return timings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--port", type=int, required=True, help="Port des lokalen /v1/chat/completions-Dienstes"
    )
    parser.add_argument("--model", required=True, help="Vollständige lokale Modell-ID")
    parser.add_argument("--timeout", type=int, default=600, help="Sekunden je Auftrag, 2–1800")
    parser.add_argument("--show-answer", action="store_true", help="Erklärung lokal ausgeben")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="chatbob-local-workbook-") as root:
        # Standalone process only. Exclude inherited production paths and keys.
        for key in list(os.environ):
            if key.startswith("CHATBOB_"):
                del os.environ[key]
        os.environ.update(CHATBOB_DATA=root, CHATBOB_SETUP_CODE="LocalOfficeExample.123")
        from server.db import migrate

        migrate()
        timings = rehearse(args.port, args.model, args.timeout, args.show_answer)
    print("Zelländerung, Rückfrage, manuelle Menge und Schwellenregel geprüft.")
    print("Die Zahlenprüfung ersetzt keine sprachliche Prüfung. Mit --show-answer den Satz anzeigen.")
    print("Laufzeiten der drei Modellaufträge in ms", timings)


if __name__ == "__main__":
    main()

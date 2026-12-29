"""T17, private automatic recognition on synthetic typed or transcribed messages."""

import pytest

from server import memory

from .helpers import account, ok, provider, start
from .test_boundaries import chat
from .test_chat import stream as stream  # noqa: PLC0414
from .test_memory_privacy import settings


@pytest.mark.parametrize(
    ("prompt", "expected"),
    [
        ("Ich mag kurze und präzise Antworten. Wie funktioniert Docker?", ("style", "short")),
        ("Ich hätte gerne ausführliche Antworten!", ("style", "long")),
        ("Bitte antworte mir immer auf Französisch.", ("language", "fr")),
        ("I prefer answers in German.", ("language", "de")),
        ("Ich nutze regelmäßig Docker.", ("technology", "use.docker")),
        ("I work with Python. How do I read a list?", ("technology", "use.python")),
        ("Ich interessiere mich besonders für Smart Home.", ("technology", "interest.smart home")),
        ("Ich verwende Windows 11, wie installiere ich Python?", ("technology", "use.windows 11")),
        ("Meine bevorzugte Währung ist CHF.", ("currency", "chf")),
        ("I prefer prices in euros", ("currency", "eur")),
        ("Ich mag Stichpunkte.", ("format", "layout.bullets")),
        ("Ich bevorzuge das Datumsformat TT.MM.JJJJ.", ("format", "date.de")),
        ("I prefer metric units.", ("units", "system.metric")),
        ("Ich mag Temperaturen in Grad Celsius.", ("units", "temp.c")),
    ],
)
def test_fixed_vocabulary(prompt, expected):
    key, label = memory.capture(prompt)
    assert key == expected == memory._key(label)


@pytest.mark.parametrize(
    "prompt",
    [
        "Übersetze: Ich mag kurze Antworten.",
        "Er sagt: Ich verwende Windows.",
        "Ich mag kurze Antworten. Meine Freundin auch.",
        "Ich mag kurze Antworten. Bitte nicht merken.",
        "Ich mag kurze Antworten. Ich bevorzuge lange Antworten.",
        "Ich mag kurze Antworten. Nur heute.",
        "Probiere es als Beispiel. Ich nutze Docker.",
        "Use Docker.",
        "Bitte nutze Tabellen.",
        "He said. I prefer English.",
        "Ich mag kurze Antworten. Für diese Aufgabe.",
        "I like short answers. For this task.",
        "Ich mag kurze Antworten. Kannst du mir eine Excel erstellen?",
        "I prefer Python sometimes.",
        "Bitte antworte einmal kurz.",
        "Ich verwende Excel. Lade die Datei hoch.",
        "Ich mag kurze Antworten. In diesem Projekt.",
        "Ich nutze Docker. Die PIN ist 1234.",
        "Ich bevorzuge kurze Antworten. Ich bin krank.",
        "Ich mag kurze Antworten. Kontakt a@example.test",
        "„Ich nutze Docker.“",
        "Ich nutze Docker?",
        "Ich bevorzuge kurze Antworten. Mein Passwort ist ein Test.",
        "if I use Docker. I prefer German.",
        "Ich nutze Docker.\n```code```".replace("\\", ""),
    ],
)
def test_no_capture(prompt):
    assert not memory.capture(prompt)


def test_t17_one_canonical_value_conflict_review_and_source_permissions(stream):
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18440")
        _, other = account(a)
        for client in (a, other):
            settings(client, memoryMode="auto", useMemory=True)
        chat(a, m, "Ich mag kurze und präzise Antworten. Wie funktioniert Docker?")
        chat(a, m, "I prefer concise replies.")
        [saved] = ok(a.get("/api/memory"))
        assert saved["text"] == "Ich bevorzuge kurze Antworten."
        request, _ = chat(a, m, "Ich mag ausführliche Antworten. Was ist ein Container?")
        assert "kurze Antworten" not in str(stream[-1])
        route = "/api/memory-offers/" + request["question"]
        assert ok(a.get(route + "/preview")) == {"text": "Ich bevorzuge ausführliche Antworten."}
        assert other.get(route + "/preview").status_code == 404
        assert ok(a.get("/api/memory")) == [saved]
        ok(a.post(route + "/dismiss"))
        assert a.get(route + "/preview").status_code == 404


def test_t17_context_only_relevant_topics(stream):
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18440")
        settings(a, memoryMode="auto", useMemory=True)
        chat(a, m, "Ich nutze regelmäßig Docker.", web="auto")
        chat(a, m, "Meine bevorzugte Währung ist CHF.")
        chat(a, m, "Ich nutze Windows 11.")
        assert len(ok(a.get("/api/memory"))) == 3
        chat(a, m, "Wie entsteht ein Regenbogen?")
        assert "Docker" not in str(stream[-1]) and "Franken" not in str(stream[-1])
        chat(a, m, "Was kosten solche Monitore?")
        assert "Franken" in str(stream[-1]) and "Docker" not in str(stream[-1])
        chat(a, m, "Wie erstelle ich einen Container?")
        assert "Docker" in str(stream[-1]) and "Franken" not in str(stream[-1])
        chat(a, m, "Ich nutze Python.", noPersonal=True)
        chat(a, m, "Ich nutze Java.", temporary=True)
        assert len(ok(a.get("/api/memory"))) == 3

"""T17 – applying preferences and previewing a hypothetical turn use the same rules."""

import pytest

from server import memory
from server.db import db

from .helpers import account, ok, start
from .test_memory_privacy import context, remember, settings

URL = "/api/memory/preview"


@pytest.mark.parametrize(
    ("text", "key"),
    [
        ("Ich habe einen Unraid-Server.", ("technology", "use.unraid")),
        ("Bei mir läuft Docker Compose.", ("technology", "use.docker compose")),
        ("Ich setze auf Home Assistant.", ("technology", "use.home assistant")),
        ("I run a Windows PC.", ("technology", "use.windows")),
        ("Auf meinem Rechner läuft Windows 11.", ("technology", "use.windows 11")),
        ("Ich möchte kurze Antworten bekommen.", ("style", "short")),
        ("Antworten hätte ich am liebsten auf Deutsch.", ("language", "de")),
        ("Ich lese deine Antworten am liebsten in Tabellen.", ("format", "layout.table")),
    ],
)
def test_preference_phrasing(text, key):
    match = memory.capture(text)
    assert match and match[0] == key and memory.preference_key(match[1]) == key


@pytest.mark.parametrize(
    "text",
    [
        "Ich habe einen Unraid-Server. Er hat die IP 10.1.1.7 und gehört der Firma.",
        "Ich nutze testweise Docker.",
        "Morgen läuft es anders. Ich nutze Windows.",
        "Die Kollegin berichtet: Bei mir läuft Docker.",
        "Ich habe einen Unraid-Server beim Kunden.",
        "Auf meinem PC läuft Windows 11. OTP 424242",
        "Antworten hätte ich ausnahmsweise gern auf Deutsch.",
        "Bei mir läuft gerade Docker.",
        "Ich nutze Windows 11. Kennwort Zitrone",
        "I use Python. My verification code is 329111",
    ],
)
def test_do_not_collect_transient_or_sensitive_context(text):
    assert memory.capture(text) is None


def state():
    with db() as c:
        return [
            c.all("SELECT * FROM " + table)
            for table in (
                "memories",
                "memory_flags",
                "messages",
                "resources",
                "history_index",
                "jobs",
                "usage",
                "audit",
            )
        ]


def test_preview_is_read_only_scoped_and_identical_to_first_turn():
    with start() as admin:
        uid, user = account(admin, "Falk")
        _, other = account(admin, "Lena")
        settings(user, memoryMode="auto", useMemory=True, historySearch=True)
        doc = remember(user, "Beträge in Euro")
        tech = remember(user, "Ich nutze Unraid.", local=True)
        frozen = state()

        def preview(text, local=False):
            return ok(user.post(URL, json={"text": text, "actor": uid, "local": local}))

        for text in (
            "Wie weit ist der Mond entfernt?",
            "Vergleiche Europa und Asien.",
            "Wie hoch beträgt die Auflösung?",
            "Gibt es kostenlose Fonts?",
            "Wann ist der Eurovision Song Contest?",
        ):
            assert preview(text)["used"] == []
        for text in ("Wie hoch ist der Einzelpreis?", "Zeig einen Preisvergleich.", "Estimated costs?"):
            assert [x["id"] for x in preview(text)["used"]] == [doc["id"]]
        example = "Was kostet ein Server?"
        expected = context(uid, example)
        current = preview(example)
        assert current["used"] == expected["context"]
        assert [x["id"] for x in current["used"]] == [doc["id"]]
        assert {x["id"] for x in preview(example, True)["used"]} == {tech["id"], doc["id"]}
        assert preview("Ich bevorzuge Schweizer Franken.")["action"] == "ask"
        assert preview("Ich nutze Docker.")["action"] == "save"
        assert preview("Ich bevorzuge Euro.")["action"] == "existing"
        assert preview("Bitte kurz für heute.")["action"] == "none"
        assert other.post(URL, json={"text": example, "actor": uid}).status_code == 409
        assert user.post(URL, json={"text": "Kennwort Zebra", "actor": uid}).status_code == 422
        assert user.post(URL, json={"text": example, "actor": uid, "local": "false"}).status_code == 422
        assert frozen == state()
        settings(user, memoryMode="ask", useMemory=False)
        assert preview("Ich nutze Docker.")["action"] == "ask" and not preview(example)["used"]
        settings(user, memoryMode="explicit")
        assert preview("Ich nutze Docker.")["action"] == "off"

"""Offline speech fixtures. Every attempted text completion fails this test."""

from tempfile import TemporaryDirectory

from tests.workday import server

if __name__ == "__main__":
    server.ANSWERS = []
    server.PHRASES = [
        "Erinnere mich in 20 Minuten an die Kontrolle.",
        "Merk dir, dass ich montags frei habe.",
        "Erinnere mich morgen um acht oder neun an den Termin.",
        "Prüfe die Datei jeden Freitag um achtzehn Uhr dreißig und melde dich nur bei Änderungen.",
        "Könntest du mich bitte morgen Abend um halb acht New Yorker Zeit an den Bericht erinnern?",
    ]
    with TemporaryDirectory(prefix="chatbob-reminders-") as home:
        server.run(home)

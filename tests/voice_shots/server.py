"""A scripted, device-free conversation in an ephemeral database."""

from tempfile import TemporaryDirectory

from tests.voice.gateway import pcm
from tests.workday import server

if __name__ == "__main__":
    # Each dictation includes one explicitly enabled partial transcription.
    server.PHRASES = [
        "Fasse die wichtigsten Punkte",
        "Fasse die wichtigsten Punkte für den Workshop zusammen.",
        "Wie teilen wir die Zeit im Workshop auf?",
        "Und wenn wir nur dreißig Minuten haben?",
    ] * 2
    server.ANSWERS = [
        "Plane zehn Minuten für den Einstieg und eine halbe Stunde für die Gruppenarbeit ein. Zum Abschluss bleiben zwanzig Minuten für die Ergebnisse.",
        "Dann reichen fünf Minuten zum Ankommen, zwanzig Minuten für die Aufgabe und fünf Minuten für die Auswertung.",
    ] * 2
    server.pcm = lambda _: pcm(8)  # pure silence, playback muted in the browser too
    with TemporaryDirectory(prefix="chatbob-voice-shots-") as home:
        server.run(home)

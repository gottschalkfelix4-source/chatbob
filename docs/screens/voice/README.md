# Sprachchat und Diktat

Diese Bildschirmaufnahmen zeigen den klassischen Sprachmodus in Chromium. Die Desktopansicht misst 1440 × 900 Pixel, die mobile Touch-Ansicht 390 × 844 Pixel. Alle Inhalte stammen aus einem temporären Testkonto. Die bewegte Kugel und die Statusanzeigen stammen direkt aus der App.

| Ablauf | Desktop | Mobil |
| --- | --- | --- |
| Diktat mit eingeschalteter Zwischenanzeige | [Vorläufiger Text](desktop/dictation.png) | [Vorläufiger Text](mobile/dictation.png) |
| Fertiges Diktat im ungesendeten Entwurf | [Dunkel](desktop/draft.png) · [Hell](desktop/draft-light.png) | [Dunkel](mobile/draft.png) · [Hell](mobile/draft-light.png) |
| Sprachchat nach einem Klick | [Mikrofon aktiv](desktop/listening.png) | [Mikrofon aktiv](mobile/listening.png) |
| Mikrofon ausgeschaltet | [Stumm](desktop/muted.png) | [Stumm](mobile/muted.png) |
| Auf das Transkript warten | [Erkennung](desktop/transcription.png) | [Erkennung](mobile/transcription.png) |
| Antwort mit Untertiteln | [Gespräch](desktop/conversation.png) | [Gespräch](mobile/conversation.png) |
| Wiedergabe pausiert | [Pause](desktop/paused.png) | [Pause](mobile/paused.png) |
| Unterbrechung durch erneutes Sprechen | [Unterbrechung](desktop/interruption.png) | [Unterbrechung](mobile/interruption.png) |
| Rückkehr zur Chatansicht während der Antwort | [Dunkel](desktop/compact.png) · [Hell](desktop/compact-light.png) | [Dunkel](mobile/compact.png) · [Hell](mobile/compact-light.png) |
| Verlauf mit geschätztem Wiedergabefortschritt und verbleibendem Text | [Verlauf](desktop/history.png) | [Verlauf](mobile/history.png) |

## Reproduzieren

Die Anwendung, der lokale Testdienst und der Browser verwenden die Ports 18460–18462. Die Tests laufen nacheinander. Ohne die Umgebungsvariable landen die Bilder ausschließlich unter `.local/voice_shots-checks/screens`.

```powershell
$env:CHATBOB_VOICE_SCREENSHOTS = '1'
try {
  .\node_modules\.bin\playwright.cmd test --config tests/voice_shots/config.ts
} finally {
  Remove-Item Env:CHATBOB_VOICE_SCREENSHOTS
}
```

Der Browser erhält ein künstliches Mikrofon aus einem virtuellen Audiostream. Der isolierte Testdienst liefert vordefinierte Transkripte, gestreamte Antworten und eine stille WAV-Datei. Der Browser spielt diese stumm ab. Für das Bild der Erkennung wird die Antwort des Testdienstes kurz zurückgehalten. Der Browser bleibt währenddessen bedienbar.

Beide Durchläufe prüften den nicht gesendeten Entwurf, zwei Gesprächsrunden mit demselben Textmodell, die Unterbrechung der tatsächlich laufenden Wiedergabe durch einen neuen Audioimpuls, den Verlauf und das Beenden aller Aufnahmespuren. Am Testdienst war jeweils höchstens eine Anfrage aktiv. Das ist ein Bediennachweis mit Testdaten. Messungen mit lokaler Erkennung und Sprachsynthese stehen in [VOICE-CHECKS.md](../../VOICE-CHECKS.md).

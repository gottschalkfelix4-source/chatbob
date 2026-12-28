# Signierte Ereignisquellen für Aufgaben

Über **Aufgaben → Ereignisquellen** kannst du dir nach einem Ereignis eine zuvor festgelegte Nachricht in Chatbob zustellen lassen. Das funktioniert auch bei geschlossenem Browser. Ein Beispiel ist eine Meldung nach dem erfolgreichen Abschluss einer lokalen Datensicherung.

Der Absender darf genau eine fortlaufende Zahl liefern. Nur der Eigentümer legt Nachricht und Limit fest. Das Ziel ist immer dessen eigenes Benachrichtigungszentrum. Der Absender erhält keinen Kontozugriff. Das Ereignis startet keinen Modellaufruf und löst weder Werkzeuge, Dateioperationen, E-Mail, Browser-Push noch weitere HTTP-Anfragen aus.

## Einrichtung

1. Wähle **Quelle hinzufügen**. Gib einen Namen, die feste Nachricht und eine Obergrenze für 24 Stunden ein. Die Vorschau zeigt den Text, den Empfänger und den Kanal.
2. Erstelle die Quelle und kopiere die Adresse und den einmalig angezeigten Schlüssel in den sendenden Dienst. Verwahre den Schlüssel im dortigen Geheimnisspeicher. Er gehört weder in die URL noch in Protokolle oder Bildschirmfotos.
3. Verwende für jede unabhängige Reihenfolge eine eigene Quelle. Der Absender muss seine letzte vergebene Nummer dauerhaft speichern und die Aufrufe nacheinander senden.
4. Über **Verlauf** prüfst du die letzten Eingänge und Änderungen. Ein Klick auf eine interne Benachrichtigung öffnet den zugehörigen Eintrag. Ein angezeigter Erfolg bedeutet, dass Chatbob die Nachricht in der lokalen Datenbank gespeichert hat. Gelesen ist sie erst nach der Markierung im Benachrichtigungszentrum.

**Pausieren** unterbindet die Zustellung bis zum Fortsetzen. **Schlüssel wechseln** macht den bisherigen Schlüssel sofort ungültig und behält Zustand und Zähler bei. **Quelle widerrufen** entfernt den Schlüssel dauerhaft und lässt den Verlauf sichtbar. Nach dem Widerruf erfordert eine neue Verbindung eine neue Quelle. Zum Erstellen und Wechseln eines Schlüssels muss die letzte Anmeldebestätigung weniger als zehn Minuten zurückliegen.

## Anfrageformat

Sende serverseitig einen HTTPS-POST an die angezeigte Adresse. Die URL enthält einen eventuell konfigurierten Pfadpräfix. Die 32 kleingeschriebenen Hex-Zeichen am Ende sind die Quellen-ID.

```http
POST /api/task-events/incoming/<quellen-id> HTTP/1.1
Content-Type: application/json
Content-Length: 8
X-Chatbob: 1
X-Chatbob-Time: <unix-sekunden>
X-Chatbob-Signature: v1=<64-kleine-hex-zeichen>

{"id":1}
```

- Erlaubt ist höchstens 128 Byte JSON mit genau einem Feld `id`. Die positive Ganzzahl muss im Bereich 1 bis 9007199254740991 liegen. Sie muss größer sein als jede bisher verbrauchte Nummer dieser Quelle. Nummern dürfen übersprungen werden.
- Ein Unix-Zeitstempel in ganzen Sekunden begrenzt die Gültigkeit. Zwischen Absender und Chatbob sind höchstens fünf Minuten Abweichung zulässig. Verwende synchronisierte Uhren.
- Übermittle eine feste Inhaltslänge. Die Anfrage darf weder Cookies, Browser-Herkunft, zusätzliche Autorisierungsdaten, URL-Parameter, Kompression noch eine blockweise Transferkodierung enthalten.
- Verwende den kopierten Schlüssel unmittelbar als ASCII-Text für HMAC-SHA256. Die Signatur umfasst das Versionskennzeichen, die Quellen-ID, den Zeitstempel und den unveränderten JSON-Inhalt in dieser Reihenfolge. Das Trennzeichen ist jeweils genau ein Byte mit dem Wert 10.

Das Python-Beispiel bereitet eine signierte Anfrage vor. Es sendet keine Daten und enthält keinen Schlüssel.

```python
import hashlib
import hmac
import json
import time
from urllib.request import Request


def prepare_event(endpoint: str, secret: str, number: int) -> Request:
    source = endpoint.rsplit("/", 1)[-1]
    stamp = str(int(time.time()))
    raw = json.dumps({"id": number}, separators=(",", ":")).encode("ascii")
    signed = f"chatbob.task-events.v1\n{source}\n{stamp}\n".encode("ascii") + raw
    signature = hmac.new(secret.encode("ascii"), signed, hashlib.sha256).hexdigest()
    return Request(
        endpoint,
        method="POST",
        data=raw,
        headers={
            "Content-Type": "application/json",
            "Content-Length": str(len(raw)),
            "X-Chatbob": "1",
            "X-Chatbob-Time": stamp,
            "X-Chatbob-Signature": "v1=" + signature,
        },
    )
```

Verwende einen HTTP-Client mit Zertifikatsprüfung und ausgeschalteter automatischer Weiterleitung. Bei einem Verbindungsabbruch prüfe zuerst den Verlauf. Ein erneuter Versuch mit derselben Nummer kann keine zweite Nachricht erzeugen. Eine neue Nummer bezeichnet ein neues Ereignis.

| HTTP-Status | Bedeutung |
| --- | --- |
| 200 | Interne Benachrichtigung und Zähler wurden gemeinsam gespeichert. |
| 400, 413, 415, 422 | Kopfzeilen, Länge oder Inhalt prüfen. |
| 401 | Signatur, Zeitstempel oder Quelle nicht gültig. |
| 403 | Anfrageart, Kontostatus oder aktuelles Aufgabenrecht lassen die Zustellung nicht zu. |
| 409 | Nummer bereits verbraucht oder Quelle pausiert. |
| 429 | Die Obergrenze der Quelle oder des Kontos ist erreicht. |

## Grenzen und Wiederholungsschutz

Pro Quelle sind 1 bis 100 zugestellte Nachrichten in einem rollierenden 24-Stunden-Fenster zulässig. Alle Quellen eines Kontos zusammen dürfen höchstens 200 zustellen. Bereits zugestellte Nachrichten widerrufener Quellen zählen bis zum Ende des Zeitfensters weiter. Es können bis zu 32 aktive, pausierte oder in den letzten 24 Stunden erstellte Quellen pro Konto verwaltet werden. Für diese lokalen Benachrichtigungen gilt wie für andere interne Erinnerungen kein Chatverbrauch.

Eine schreibende Datenbanktransaktion prüft den hinterlegten Schlüssel erneut, die aktuelle Kontoberechtigung, den Zustand und beide Obergrenzen. Sie speichert die neue Nummer und das Ergebnis atomar mit der Benachrichtigung. Auch bei einer Pause, einer Kontosperre, entzogenem Aufgabenrecht oder ausgeschöpftem Budget wird eine **gültig signierte und frische neue Nummer** verbraucht. Solche Meldungen werden später niemals automatisch nachgeholt. Unsignierte oder ungültige Pakete verändern den Zähler nicht.

Der Server speichert den Schlüssel verschlüsselt. Schlüssel und Signaturen fehlen in Listen, Verlauf und Änderungsprotokoll. Die Ansicht zeigt die letzten 50 Eingänge und die letzten 50 Änderungen. Ein älterer verlinkter Eingang wird zusätzlich geladen. Fehlversuche gültig signierter Absender sind auf 50 Einträge pro Quelle begrenzt. Die letzte verarbeitete Nummer bleibt beim Aufräumen erhalten.

Für die Sicherung entfernt `task_events.scrub(c)` die Quellen, ihren Verlauf und die daran gebundenen Hinweise. Ein zurückgespieltes Archiv darf keine früheren Schlüssel wieder aktivieren. Nach einer Wiederherstellung müssen die Quellen neu eingerichtet werden.

## Isolierte Prüfung

Die [Serverfälle](../tests/events/test_ingress.py) prüfen unter anderem parallele Zustellung, Neustart, Rollenentzug, Kontosperre, Schlüsselwechsel, fremde Konten, Zeitabweichung, ungültige Nutzdaten, lokale Budgets, Transaktionsabbruch und Sicherungsbereinigung. Die [Browserfälle](../tests/events/events.spec.ts) prüfen Erstellung, Vorschau, Verknüpfung zum konkreten Eingang, Bearbeitung, Widerruf und die mobile Bedienung. Sie laufen auf den Loopback-Ports 18463 und 18464 mit temporären Konten, einer simulierten Zwischenablage und einem lokalen Pfadpräfix.

```powershell
uv run --offline --frozen python -m pytest -q tests/events
.\node_modules\.bin\playwright.cmd test --config tests/events/playwright.config.ts --output .local/event-checks/results
```

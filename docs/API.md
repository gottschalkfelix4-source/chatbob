# Persönliche Plattform-API

Mit einem persönlichen Chatbob-Schlüssel kann ein Textclient eigene Gespräche führen, laufende Antworten abrufen und auf Wunsch eigene Chat-Zweige exportieren. Der Client verwendet die Chatbob-Adresse einschließlich Pfadpräfix. Zugangsdaten der nachgelagerten Modelle bleiben auf dem Server. Die Plattform spricht ein eigenes Protokoll.

## Schlüssel anlegen und widerrufen

1. Im Browser **Einstellungen → Sicherheit → Persönliche API-Schlüssel → Erstellen** öffnen. Dafür brauchst du die Rechte für API und Chat. Nach zehn Minuten kann eine erneute Anmeldebestätigung nötig sein.
2. Bezeichnung, Laufzeit von 1 bis 90 Tagen und mindestens ein zentral eingerichtetes Modell wählen. Standard sind sieben Tage und Textchat. Mit **Nur lokale Modelle ohne Weiterleitung** fällt die Auswahl auf interne Verbindungen zurück, die laut Instanzkonfiguration keine Daten weiterleiten. Für einen Download zusätzlich den Export erlauben.
3. Vor dem Erzeugen Bezeichnung, Modellkennung, Anbieter und Adresse prüfen. Ändert sich Modell oder Verbindung während der Auswahl, wird die Ausstellung für diesen Stand abgelehnt. Auswahl nach Aktualisierung erneut prüfen.
4. Den einmalig angezeigten Wert in der geschützten Umgebung des Clients ablegen. Keine Schlüssel in URLs, Protokolle oder Quellcode aufnehmen. Nur an die angezeigte Chatbob-Basisadresse senden. Die Adresse kann etwa `https://chat.example.invalid/labor/chatbob/api/v1/` lauten.
5. Unter **Sicherheit** im Eintrag **API-Berechtigungen** die verbleibende Auswahl, Laufzeit und Audit-Referenz prüfen. **Widerrufen** sperrt den Schlüssel. Die Kontoanmeldung bleibt bestehen. Ein neuer Schlüssel eröffnet einen eigenen Bereich und kann alte Aufträge eines anderen Schlüssels nicht lesen.

Die Oberfläche zeigt die ursprüngliche Auswahl mit aktuell erreichbaren Modellen. Maßgeblich sind die live geprüften Rechte. Veränderungen an Gruppen, Modellen und Verbindungen können den Umfang weiter begrenzen. Verliert ein lokales Modell die lokale Einstufung, können lokale Schlüssel darüber auch keine alten Antworten abrufen. Nach einem Entzug endet die weitere Ausgabe. Bereits empfangener Text lässt sich nicht zurückholen. Lief ein Auftrag beim Entzug, beendet der Server ihn und erfasst die Nutzung bis dahin. Der Widerruf löscht keine Chatverläufe.

## Aufruf und Datenumfang

Jede Anfrage unter der Basisadresse braucht genau einen Header `Authorization: Bearer <persönlicher Chatbob-Schlüssel>`. POST verwendet UTF-8-JSON. Im Browser genutzte Sitzungscookies reichen hier nicht aus. Ein Plattformschlüssel ist für die übrigen Browser-Endpunkte gesperrt.

| Methode und relativer Pfad | Ergebnis |
| --- | --- |
| GET `scope` | `actions`, derzeit nutzbare lokale Modell-IDs in `models`, `localOnly` und `expires` in Millisekunden seit 1970 UTC. |
| GET `models` | `models` mit Profil, lokaler `id`, Anbieterkennung `exact`, Ziel `target`, `external`, Modellrevision und Verbindungsrevision. |
| POST `plan` | Prüft die Textanfrage und liefert `targets` mit Ziel, Parametern, Budget, Währung und Warnungen. `consent` zeigt eine erforderliche Bestätigung an. Planung löst keine Generierung aus. |
| POST `send` | Übernimmt die Textanfrage. Liefert `chat`, `question` und die Antwort-IDs `answers` in Modellreihenfolge. |
| POST `requests/status` | Mit `{"request":"example-turn-0001"}` nach einer unterbrochenen Übermittlung prüfen. `received: true` enthält dieselben IDs, `received: false` bedeutet kein Treffer für diesen Schlüssel. |
| GET `messages/{id}` | Aktueller Stand mit `seq`, `state`, `text` und `meta`. |
| GET `messages/{id}/events` | Als Server-Sent Events fortlaufend bis zum Abschluss lesen. |
| POST `messages/{id}/stop` | Diese Antwort abbrechen. Bei mehreren Antworten je Antwort-ID aufrufen. |
| GET `chats/{id}` | Eigene Nachrichten, einschließlich Zweigen. |
| GET `chats/{id}/export?format=json` | Aktueller Zweig. Optional `leaf` auf eine Antwort-ID setzen. Formate sind `json`, `md`, `txt`, `pdf`, `docx`. Benötigt Exportrecht auf Konto und Schlüssel sowie Downloadrecht auf den Chat. |

Ein Textauftrag benötigt eine eigene `request`-Kennung mit 8 bis 128 Zeichen, `text` und `models` mit einer bis vier unterschiedlichen lokalen IDs aus `GET models`. Für die nächste Nachricht setzt du `chat` und als `parent` die ausgewählte Antwort-ID. Neue Nachricht, neue Kennung. Mit `local: true` bindest du das Gespräch zusätzlich an lokale Ziele. Für `output`, `params` und die Modi `auto`, `fast`, `deep`, `learn` oder `write` gelten dieselben Modellgrenzen und Richtlinien wie im Browser.

Prüfe für jeden geplanten Auftrag die Zieladressen und Budgetangaben. Wenn `consent` gilt, muss dein Client die ausdrückliche Entscheidung zur Datenweitergabe einholen und erst danach denselben Auftrag mit dem zusätzlichen Feld `approval` aus dem Plan senden. Die Freigabe ist an Auftrag, Kontext, Ziele und Schlüssel gebunden und fünf Minuten gültig. Bei `428` neu planen und erneut prüfen. Eine Planung reserviert kein Budget. Bei der Übernahme prüft Chatbob Grenzen und Berechtigungen nochmals. Die Nutzung zählt für das zugehörige Konto.

Zugänglich sind ausschließlich eigene Textchats dieses Schlüssels. Browserunterhaltungen, Chats anderer Schlüssel, persönliche Verbindungen, Dateien, private Profile, Erinnerungen, Projekte, Assistenten, Werkzeuge, Suche und Sprache sind ausgeschlossen. Ergänzt der Nutzer in einem API-Gespräch Beiträge über den Browser, ist dieser gemischte Verlauf künftig für den Schlüssel gesperrt. Die [Übernahme vorhandener Chats und Vorlagen](IMPORT.md) bleibt ein eigener Vorgang mit Vorschau im Browser.

## Python-Beispiel

Das Beispiel verwendet `httpx` aus der Projektumgebung. Die Basisadresse erhältst du bei der Schlüsselerstellung. Trage sie über `CHATBOB_PLATFORM_BASE` ein und hinterlege den Schlüssel nur zur Laufzeit in `CHATBOB_PLATFORM_KEY`. Die TLS-Prüfung bleibt aktiv. Das Beispiel wartet vor jedem Versand auf Zustimmung.

```python
import os
from uuid import uuid4

import httpx

base = os.environ["CHATBOB_PLATFORM_BASE"].rstrip("/") + "/"
if not base.startswith("https://") or not base.endswith("/api/v1/"):
    raise ValueError("Vollständige HTTPS-Basisadresse prüfen")
auth = {"Authorization": "Bearer " + os.environ["CHATBOB_PLATFORM_KEY"]}

with httpx.Client(base_url=base, headers=auth, follow_redirects=False,
                  trust_env=False, timeout=60) as client:
    scope = client.get("scope").raise_for_status().json()
    models = client.get("models").raise_for_status().json()["models"]
    for entry in models:
        print(entry["id"], entry["name"], entry["target"])
    selected = input("Lokale Modell-ID wählen → ").strip()
    if selected not in scope["models"]:
        raise ValueError("Modell derzeit nicht freigegeben")
    body = {"request": uuid4().hex, "models": [selected], "text": "Wie viel ist 2 + 3?"}
    plan = client.post("plan", json=body).raise_for_status().json()
    for target in plan["targets"]:
        print(target["target"], target["external"], target["budget"], target["warnings"])
    if input("An dieses Ziel senden? [ja] ").strip().lower() != "ja":
        raise SystemExit
    if plan["consent"]:
        body["approval"] = plan["approval"]
    try:
        job = client.post("send", json=body).raise_for_status().json()
    except httpx.TransportError:
        job = client.post("requests/status", json={"request": body["request"]}).raise_for_status().json()
        if not job["received"]:
            raise
    mid = job["answers"][0]
    with client.stream("GET", f"messages/{mid}/events") as response:
        response.raise_for_status()
        for line in response.iter_lines():
            if line == "event: revoked":
                raise PermissionError("Zugriff entzogen")
    message = client.get(f"messages/{mid}").raise_for_status().json()
    print(message["state"], message["text"])
```

## Wiederverbinden und Fehler behandeln

- Nach einem Verbindungsabbruch zuerst `requests/status` prüfen. Wenn eine Wiederholung erforderlich ist, denselben unveränderten Auftrag mit derselben Kennung senden. Eine schon angenommene Kennung erzeugt keine zweite Antwort. Änderungen etwa an Text, Modellliste oder Zweig können `409` auslösen. Für veränderte Parameter immer eine neue Kennung verwenden.
- Ein SSE-Ereignis ohne Ereignisnamen enthält den vollständigen Stand als einzeiliges JSON in `data:`. Das Feld `id:` entspricht `seq`. Den bisherigen Stand ersetzen. `waiting` und `running` laufen weiter. Bei einem terminalen Zustand auch `meta.error` beachten.
- Mit `?delta=true&after=17` startet die Verbindung mit einem vollständigen Stand. Bei `event: delta` nur dann `append` anhängen, wenn `id` der Antwort-ID und `base` exakt der letzten Sequenz entsprechen. Danach `seq` übernehmen. Bei Abweichung einen neuen vollständigen Stand laden. Die letzte Antwort ist wieder ein vollständiger Stand. Ein Reconnect liefert den aktuellen Zustand, kein Protokoll sämtlicher Zwischenstände.
- Nach `event: revoked` die Ausgabe sperren. `401` steht für eine fehlende oder ungültige Anmeldung, `403` für fehlende Rechte oder gesperrte Datenziele, `404` auch für nicht zugängliche Einträge. `413` betrifft Größen- oder Kontextgrenzen, `422` ungültige Eingaben und `429` erreichte Limits. Bei technischen Fehlern den `X-Support-Code` weitergeben. Den Schlüssel stets weglassen.
- Ausstellung und gezielter Widerruf sind über die gekürzte Audit-Referenz zuordenbar. Erfolgreich übernommene Aufträge, Abbruch und Export werden mit Ressourcenkennungen protokolliert. Chatinhalt und Nutzungswerte bleiben wie im Browser Teil des geschützten Datenbestands.

Die isolierten [HTTPS-Prüfungen](PROXY-CHECKS.md) enthalten den echten Browserablauf und einen Stream mit absichtlicher Wiederverbindung.

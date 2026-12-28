# Medien und Einzelbilder

## Galerie und Bearbeitung

Unter **Entdecken → Medien** liegen Bilder, Videos und Audiodateien aus der eigenen und der freigegebenen Bibliothek. Der Filter bezieht alle erreichbaren Medien ein, auch wenn gerade nur eine Seite angezeigt wird. Eine Datei zeigt in der Detailansicht die aktuelle Version, das Erstellungsdatum und die Dateigröße. Bei erzeugten Medien stehen dort zusätzlich Modell, Dienst, tatsächliche Abmessungen oder Laufzeit und eine eventuell gemeldete Lizenz. Angaben des Anbieters sind ungeprüft.

1. Wähle Bild, Video oder Audio aus. „Nur lokale Verarbeitung“ sperrt externe Dienste. Bei einer lokalen Referenz oder einem lokalen Projekt ist die Bindung verpflichtend.
2. Trage die Beschreibung ein. Bei Bildern lassen sich Seitenverhältnis und Ausgabeformat wählen. Für eine Bearbeitung lade eine Referenz hoch oder markiere bis zu vier vorhandene Bilder mit dem Pluszeichen. Als Ziel kommt derselbe Projektbereich wie für die Referenzen infrage. Die Bilder müssen dauerhaft gespeichert und für die Verwendung freigegeben sein.
3. Ziehe auf der ersten Vorlage bis zu zwölf Rechtecke auf. Alternativ gib Position und Größe in Prozent ein. Der Dienst erhält eine PNG-Maske mit transparenten Bereichen. Ohne Markierung kann er das ganze Bild ändern. Markierungen sind eine Arbeitsanweisung für das Modell. Kontrolliere das Resultat vor einer Weitergabe.
4. Über „Auftrag prüfen“ siehst du die Beschreibung, den konkreten Endpunkt, die Referenzversionen und die Kostenschätzung. Erst die Bestätigung startet die Erzeugung. Jedes Ergebnis wird als **neue Datei** gespeichert. Vergleiche es mit der ersten Referenz, sofern diese noch für dich sichtbar ist. Die Funktion „Variante erstellen“ öffnet eine neue Bearbeitung mit dem aktuellen Bild als Vorlage.
5. „Im Chat weiterverwenden“ hängt die Datei an den Entwurf an. Bei Bildern kannst du auch „Im Chat beschreiben“ oder „Im Chat vergleichen“ wählen, die Frage eingeben und vor dem Senden das Modell prüfen. Bilderkennung erfordert ein zulässiges Chat-Completions-Modell mit bestätigter oder manuell gesetzter Bildfähigkeit. Der Chatadapter begrenzt Bilder auf 5 MiB. OCR nutzt den separaten Dokumentendienst mit Wissens- und Bearbeitungsrecht. Aktiviere ihn bei Bedarf nach [Betriebsanleitung](OPERATIONS.md).
6. In der Auftragsliste stehen Zustand, Laufzeit und geschätzte Gebühren. Laufende Aufträge lassen sich abbrechen. Die Galerie bietet Vorschau und je nach Export- und Dateirecht den Originaldownload. Bei Audio und Video entscheidet der Browser über die decodierbaren Codecs.

[Bearbeitung mit markiertem Testbereich](screens/desktop/media.png) · [Mobile Galerie](screens/mobile/media.png)

## Kamera oder Bildschirm

Öffne im Chat **Anhänge und Werkzeuge** und wähle **Foto aufnehmen** oder **Bildschirmfoto aufnehmen**. Das sind getrennte Aufnahmewege. Erst „Kamera starten“ oder „Bildschirm auswählen“ fordert die jeweilige Browserfreigabe an. Wähle nach Möglichkeit nur das benötigte Fenster. Die lokale Vorschau zeigt die Quelle und einen auch beim Scrollen erreichbaren Stopp.

* Es wird kein Livestream zum Server oder Modell übertragen. Die Vorschau fordert keine Tonspur an. Die gewünschten Obergrenzen sind 15 Bilder pro Sekunde für die Kamera und 5 für die Bildschirmvorschau. Der Browser entscheidet über die unterstützten Aufnahmeparameter.
* „Einzelbild aufnehmen“ beendet die Quelle sofort, bevor der Browser das Bild als JPEG kodiert. Es bleibt zunächst in diesem Tab. Die längste Kante ist höchstens 1.600 Pixel lang. Die Zeichnung auf einer lokalen Zeichenfläche entfernt eingebettete Dateimetadaten. Vor dem Anhängen das gesamte Bild auf vertrauliche Informationen prüfen.
* Erst „Bild anhängen“ lädt das bestätigte Einzelbild in den aktuellen Chatbereich hoch. Nur ein Modell mit bestätigter Bildeingabe kann hier ausgewählt werden. Die Übermittlung an das Modell erfolgt getrennt durch Senden der Chatnachricht. Für weitere Aufnahmen ist eine neue Auswahl erforderlich.
* „Stopp“, Schließen, Ausblenden des Tabs, Trennen der Quelle und Verlassen des Chats stoppen die Medienverbindung. Eine verspätete Freigabe nach Abbruch wird verworfen. Ein Wiederverbinden startet keine Aufnahme. Scheitert die Freigabe, eignet sich „Einzelbild auswählen“ mit einer PNG-, JPEG- oder WebP-Datei bis 16 MiB. Auch hier erfolgt zuerst eine lokale Vorschau.
* Voraussetzung sind HTTPS oder localhost und ein Browser mit [Kamerazugriff](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) beziehungsweise [Bildschirmfreigabe](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia). Die Freigabe betrifft nur dieselbe Herkunft. Wenn der Browser es unterstützt, bleibt der Fokus [bei der Vorschau](https://developer.mozilla.org/en-US/docs/Web/API/CaptureController/setFocusBehavior). Wechselt der Browser beim Teilen trotzdem den Tab, kann das Ausblenden die Vorschau aus Datenschutzgründen beenden.

[Lokale Vorschau mit künstlicher Quelle](screens/desktop/capture.png) · [Stopp auf kleinem Bildschirm](screens/mobile/capture.png)

## Einrichtung der Mediendienste

Die Dienste **Bilder**, **Video** und **Audio** unter **Verwaltung → Dienste** sind unabhängig. Ein fehlender Dienst blockiert die anderen Wege und die Galerie nicht. Die betreffenden Konten brauchen „Medien“, zum Erzeugen außerdem „Upload“. Setze je Dienst Verbindung, exakte Modell-ID und bei bekanntem Tarif einen belastbaren Preis oder eine konservative Obergrenze in EUR je Bild bzw. je Ausgabesekunde. Null bedeutet kostenlos. Ohne Preis blockiert ein aktives hartes Kostenlimit den Versand.

Alle Abfragen laufen serverseitig über die geprüfte Verbindung. Der Browser sieht keinen Anbieterschlüssel. Ein internes Ziel mit aktivierter Weiterleitung gilt als extern. Die Angabe von Dienst und Modell allein belegt keine Kompatibilität. Vor dem Freischalten mit einer neutralen Probe testen und die Gebühren prüfen.

| Dienst | Vertrag für die Gegenstelle |
| --- | --- |
| Bild | `POST /v1/images/generations` als JSON mit `model`, `prompt`, `n=1`, `size` und `output_format` als `png`, `jpeg` oder `webp`. Für klassische PNG-Dienste wahlweise `response_format=b64_json`. |
| Bildbearbeitung | `POST /v1/images/edits` als Multipart mit denselben Parametern, einer PNG-Datei `image` oder mehreren `image[]` und optional `mask`. Transparente Pixel markieren zu ändernde Flächen. Eingaben werden gedreht, wenn die EXIF-Orientierung dies vorsieht. Pro Vorlage maximal 12 MiB und 12 Megapixel, zusammen maximal 24 MiB. |
| Video | `POST /v1/videos` als JSON mit `model`, `prompt`, `size` (1280×720 oder 720×1280), `seconds` als Zeichenkette (4, 8 oder 12), optional `input_reference.image_url` als eingebettete PNG-Daten. Die Ausgabe muss eine vollständige MP4-Datei mit Videospur, Abmessungen und Laufzeit sein. |
| Audio | `POST /v1/audio/generations` als JSON mit `model`, `prompt`, `duration` in Sekunden (1 bis 30) und `response_format=wav`. Die Ausgabe muss unkomprimiertes PCM-WAV mit einem oder zwei Kanälen und 8 bis 96 kHz sein. Dies ist ein eigener Adapter für Soundeffekte und Audiobeschreibungen. Gesprochene Chatantworten laufen separat über [Sprachausgabe](VOICE.md). |

Die Bildverträge orientieren sich an der [Images-Schnittstelle](https://developers.openai.com/api/reference/resources/images) und [Bildbearbeitung](https://developers.openai.com/api/reference/resources/images/methods/edit). Der Videovertrag ist für selbst bereitgestellte kompatible Dienste gedacht. Die [historische OpenAI-Videoschnittstelle](https://developers.openai.com/api/reference/resources/videos/methods/create) wurde laut Anbieter am 24.09.2026 eingestellt. Dieser Adapter setzt keinen dort verfügbaren Dienst voraus.

**Rückgaben.** Der Dienst kann die Rohdatei oder JSON mit `data[0].b64_json` bzw. `b64_json` und optionalem `license` liefern. Externe Downloadlinks, Weiterleitungen und bloße Textbeschreibungen zählen nicht als Medienausgabe. Ergebnisse sind auf 32 MiB begrenzt. Die Videoschnittstelle prüft den MP4-Container, keine vollständige Decodierung jeder Spur.

**Asynchrone Aufträge.** Ein kompatibler Dienst darf stattdessen `{"id":"job_1","status":"queued"}` zurückgeben. Die Statusabfrage verwendet GET an derselben Route mit angehängtem `/job_1`, ungefähr alle zwei Sekunden und seriell pro Host. Bekannte laufende Zustände sind `queued`, `pending`, `running` und `in_progress`. `progress` ist optional in Prozent. Bei `completed` folgt GET auf `/job_1/content`. Eine explizite Abbrucherweiterung kann POST auf `/job_1/cancel` annehmen. Bei nicht unterstützter oder fehlgeschlagener Stornierung kann der Anbieter weiterrechnen. Die Anwendung verwirft dann die lokale Ausgabe. Das Gesamtzeitlimit beträgt 15 Minuten.

**Rechte und Abrechnung.** `POST /api/media/plan` erzeugt eine fünf Minuten gültige, an Sitzung und Vorschau gebundene Freigabe. Die Anwendung überprüft die bestätigten Parameter einschließlich Modell, Route, Kosten, Maske und Versionen vor `POST /api/media/jobs` erneut. Gleiche Auftragskennungen desselben Benutzers wiederholen den Auftrag nicht. Status und Abbruch sind nur für den Auftraggeber verfügbar. Der Dienst prüft laufend Sitzung, Rechte, Dateiversion, lokale Bindung und den unveränderten Dienst. Eine entzogene Berechtigung unterbindet auch die spätere Speicherung.

Bilderzahl, Audiominuten, geschätzte Kosten und belegte Parallelkapazität werden vor dem Versand in derselben Transaktion reserviert. Parallel laufende Medienaufträge bleiben auch über Periodengrenzen sichtbar. Ohne Versand wird die Reservierung freigegeben. Bei unklarer Abrechnung nach einem bereits begonnenen Versand bleibt die konservative Schätzung bestehen. Die Dateigröße und der verfügbare Speicher werden vor der endgültigen Speicherung geprüft. Bei einem Neustart markiert die Anwendung offene Aufträge als unterbrochen und gibt eindeutig noch nicht versandte Reservierungen frei. Es gibt keinen automatischen erneuten Versand.

Die Auftragsdatenbank speichert Status, Uhrzeiten, Dienstnamen, Modell, Schätzung, Referenzkennungen, Versionsnummern und einen Fingerabdruck des Auftrags. Sie enthält weder den Klartext der Bildbeschreibung noch Medienbytes. Die Medien selbst liegen in der normalen Dateiversionierung. Aufträge bleiben dem Konto zugeordnet, die Oberfläche zeigt die 50 jüngsten und laufenden Einträge. Temporäre Chats unterstützen keine persistente Erzeugung aus dieser Ansicht.

## Testumfang

```sh
uv run python -m pytest -q tests/test_media.py
npx playwright test --config tests/media/playwright.config.ts
```

Die Prüfungen verwenden ausschließlich temporäre Testkonten, Loopback-HTTP-Dienste und selbst erzeugte synthetische Fixtures. Einfarbige Raster, ein stummes schwarzes MP4-Einzelbild und PCM-Stille belegen die Übertragungs- und Wiedergabewege. Die Tests ersetzen Kamera und Bildschirm vollständig durch virtuelle Canvas-Streams. Browserzugriff auf echte Geräte, externer Modellversand, akustische Qualität und Bildqualität eines echten Generators sind nicht Gegenstand der Prüfung. Die optionalen Ausbaustufen Medienzeitleiste, 3D-Vorschau und automatische Untertitel sind nicht implementiert.

Im Prüflauf am 28.12.2026 bestanden dreizehn API- und acht Browserprüfungen. Dabei wurden auch der Vergleich mit einer Originalversion, die Maskentransparenz, der tatsächliche MP4- und WAV-Metadatenabruf im Browser, die Bindung der Preisfreigabe, der Abbruch beim Anbieter, der Entzug des Medienrechts und Änderungen der Verbindung während der Bearbeitung sowie die Stopp-Schaltfläche bei 600 × 320 CSS-Pixeln überprüft.

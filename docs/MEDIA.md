# Medien und Einzelbilder

## Galerie und Bearbeitung

Unter **Entdecken → Medien** liegen Bilder, Videos und Audiodateien aus der eigenen und der freigegebenen Bibliothek. Der Filter bezieht alle erreichbaren Medien ein, auch wenn gerade nur eine Seite angezeigt wird. Eine Datei zeigt in der Detailansicht die aktuelle Version, das Erstellungsdatum und die Dateigröße. Bei erzeugten Medien stehen dort zusätzlich Modell, Dienst, tatsächliche Abmessungen oder Laufzeit und eine eventuell gemeldete Lizenz. Angaben des Anbieters sind ungeprüft.

1. Wähle Bild, Video oder Audio aus. „Nur lokale Verarbeitung“ sperrt externe Dienste. Bei einer lokalen Referenz oder einem lokalen Projekt ist die Bindung verpflichtend.
2. Trage die Beschreibung ein. Bei Bildern lassen sich Seitenverhältnis und Ausgabeformat wählen. Für eine Bearbeitung lade eine Referenz hoch oder markiere bis zu vier vorhandene Bilder mit dem Pluszeichen. Als Ziel kommt derselbe Projektbereich wie für die Referenzen infrage. Die Bilder müssen dauerhaft gespeichert und für die Verwendung freigegeben sein.
3. Ziehe auf der ersten Vorlage bis zu zwölf Rechtecke auf. Unter **Bereich in Prozent eingeben** kannst du Position und Größe direkt eingeben oder eine nummerierte Markierung auswählen, korrigieren und übernehmen oder einzeln löschen. Der Pfeil neben einer weiteren Vorlage setzt sie an die erste Stelle, sobald alle bisherigen Markierungen entfernt sind. Der Dienst erhält eine PNG-Maske mit transparenten Bereichen. Ohne Markierung kann er das ganze Bild ändern. Markierungen sind eine Arbeitsanweisung für das Modell. Kontrolliere das Resultat vor einer Weitergabe.
4. Über „Auftrag prüfen“ siehst du die Beschreibung, den konkreten Endpunkt, die Referenzversionen und die Kostenschätzung. Erst die Bestätigung startet die Erzeugung. Jedes Ergebnis wird als **neue Datei** gespeichert. Vergleiche es mit der ersten Referenz, sofern diese noch für dich sichtbar ist. Die Funktion „Variante erstellen“ öffnet eine neue Bearbeitung mit dem aktuellen Bild als Vorlage.
5. „Im Chat weiterverwenden“ hängt die Datei an den Entwurf an. Bei Bildern kannst du auch „Im Chat beschreiben“ oder „Im Chat vergleichen“ wählen, die Frage eingeben und vor dem Senden das Modell prüfen. Bilderkennung erfordert ein zulässiges Chat-Completions-Modell mit getesteter, manuell gesetzter, gemeldeter oder dokumentierter Bildfähigkeit. Der Chatadapter begrenzt Bilder auf 5 MiB. OCR nutzt den separaten Dokumentendienst mit Wissens- und Bearbeitungsrecht. Aktiviere ihn bei Bedarf nach [Betriebsanleitung](OPERATIONS.md).
6. In der Auftragsliste stehen Zustand, Laufzeit und geschätzte Gebühren. Laufende Aufträge lassen sich abbrechen. Die Galerie bietet Vorschau und je nach Export- und Dateirecht den Originaldownload. Bei Audio und Video entscheidet der Browser über die decodierbaren Codecs.

[Bearbeitung mit markiertem Testbereich](screens/desktop/media.png) · [Mobile Galerie](screens/mobile/media.png)

### Vergleichen und Varianten prüfen

Der Herkunftsfilter unterscheidet **Hochgeladen**, **Generiert** und **Mit Vorlage**. Die letzte Gruppe ist eine Teilmenge der generierten Dateien. Die Suche findet auch Modell- und Dienstnamen.

* Für einen visuellen Vergleich zwei Bilder als Referenzen wählen und **Bilder nebeneinander** öffnen. Bei **Überblenden** zeigt die Trennlinie die linke und rechte Quelle. Den Anteil per Touch, Maus oder Pfeiltasten ändern. Beide Ansichten behalten die jeweiligen Seitenverhältnisse bei. Für diesen Vergleich ruft der Browser nur die eigenen Chatbob-Vorschauen ab.
* Bei einem eigenen Ergebnis mit Referenz öffnet die Detailansicht die damalige Vorlagenversion. Das funktioniert auch außerhalb der jüngsten 50 abgeschlossenen Aufträge. Bei mehreren Referenzen ist ein Wechsel möglich. Fehlt die erste Vorlage oder ihr Leserecht, rückt keine andere automatisch nach. Wer nur das Ergebnis freigegeben bekam, erhält daraus keine fremden Auftragsdaten oder Bildreferenzen.
* Die Vorschau zeigt die tatsächlichen Abmessungen oder die Laufzeit. Weichen sie vom eigenen Auftrag ab, erscheint auch die bestellte Größe oder Dauer. **Variante erstellen** übernimmt das Bild als neue Vorlage, dessen Ausgabeformat und, sofern bekannt und unterstützt, die bestellte Größe. Markierungen werden geleert. Vor dem nächsten Versand Beschreibung und Auftrag erneut prüfen.
* **Im Chat vergleichen** hängt beide angezeigten Versionen an, sofern ihre Nutzung erlaubt ist. Der Versand erfordert eine eigene Chatnachricht.

## Medienzeitleiste und Fundstellen

Öffne unter **Entdecken → Medien** ein Video oder eine Audiodatei. **Zeitleiste öffnen** wechselt zur Datei im Chat. Auch eine direkt angehängte Datei lässt sich dort öffnen. Wiedergabe, Geschwindigkeit und Positionsregler funktionieren mit den Codecs des Browsers. Über die Pfeiltasten am Regler und die Tasten für vorherige und nächste Zeitmarke erreichst du gezielt einzelne Stellen. Beim Wechsel in einen anderen Arbeitsbereich, in den mobilen Chat oder in den Hintergrund pausiert die Wiedergabe und eine laufende Vorschauanfrage wird abgebrochen.

### Drei getrennte Spuren

| Funktion | Verarbeitung | Gespeicherte Zeitmarke |
| --- | --- | --- |
| Transkribieren | Bis zu zehn Minuten Ton. Die lokale Aufbereitung zerlegt die Tonspur in Abschnitte von etwa 30 Sekunden. Nach Prüfung von Dienst, Inhalt, Abschnittszahl und Kosten gehen ausschließlich die Tonabschnitte nacheinander an den gewählten Spracherkennungsdienst. | Anfang und Ende des Abschnitts, etwa `00:00:30 · A` |
| Standbilder untersuchen | Im Video zu einer ganzen Sekunde springen und **markieren** wählen. Bis zu sechs Standbilder mit Frage vor dem Senden prüfen. Nur die angezeigte Auswahl geht nach Freigabe an das zugelassene Bildmodell. | Einzelbild, etwa `00:00:04 · V` |
| Bildtext erkennen | Bis zu sechs Standbilder markieren. **Text lokal erkennen** liest deutschen und englischen Text mit Tesseract im lokalen Dokumentendienst. Der Prüfbereich zeigt jedes Vorschaubild und seinen erkannten Text. Erst **Bildtext speichern** übernimmt genau dieses Ergebnis. Es erfolgt kein Modellaufruf. | Einzelbild, etwa `00:00:04 · OCR` |

Für die Aufbereitung werden aktuelle Dateiversion, Nutzungs- und Bearbeitungsrecht sowie Office-Zugriff benötigt. Hinzu kommen für OCR das Wissensrecht, für Spracherkennung der Sprachzugriff und für die Bildanalyse ein zugelassenes Bildmodell. Die lokale [Dokumentenbrücke](OPERATIONS.md) übernimmt das Extrahieren von Bildern, die Tonumwandlung und OCR. Unkomprimiertes Mono-PCM mit 16 Bit im WAV-Container kann der Server direkt verarbeiten. Bei lokaler Bindung bleiben externe Ziele gesperrt.

Alle Personen mit Leserecht für die Datei können gespeicherte Zeitmarken sehen. Eine Bestätigung ist fünf Minuten gültig und an Sitzung, Rechte, Datei, Version, Auswahl sowie bestehende Einträge gebunden. Bei lokaler OCR enthält das Bestätigungsticket nur einen Prüfwert. Geänderte Texte werden abgewiesen. Fehler, unlesbare Standbilder und veraltete Bestätigungen lassen die bisherigen Einträge unverändert. Eine neue Transkription ersetzt die Tonspurtexte. Erneute Bildanalyse oder OCR ersetzt nur die gewählten Sekunden der jeweiligen Spur. Insgesamt sind höchstens 100 Einträge pro Version möglich.

### Suchen, weiterfragen und exportieren

Mit **Zeitmarken durchsuchen** nach Text oder einer Uhrzeit suchen. Bei mehreren Spuren erlaubt **Art der Zeitmarke** eine weitere Eingrenzung. Eine Zeitmarke öffnet die Sekunde im Player und markiert die zugehörige Fundstelle. **Im Chat verwenden** hängt die gespeicherte Dateiversion mit diesem Bezug an den Entwurf an. Der Nutzer sendet anschließend selbst. Bei kurzen Dateien kann der Chat alle Zeitmarken verwenden. Die Quellen der Antwort führen zum jeweiligen Abschnitt oder Standbild zurück. Auch für die Dokumentensuche werden die neuen Texte nach dem Speichern berücksichtigt.

Die Untertiteltaste schaltet das Transkript ein oder aus. Bei Video nutzt die Anwendung die Textspur des Browsers, bei Audio eine eingeblendete Textzeile. Wer exportieren und die Datei herunterladen darf, erhält über **Untertitel (.vtt)** eine WebVTT-Datei mit den Tonabschnitten. Bildbeschreibungen und OCR bleiben getrennt. Zeitangaben gelten pro Abschnitt, an Grenzen können Wörter fehlen. Geringe Schriftgröße, Bewegung oder die auf höchstens 768 Pixel verkleinerten Standbilder können die Texterkennung einschränken.

[Whiteboards und 3D-Vorschau](CANVAS.md) sind getrennt dokumentiert.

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

Die Auftragsdatenbank speichert Status, Uhrzeiten, Dienstnamen, Modell, Schätzung, Referenzkennungen, Versionsnummern, die Anzahl der Markierungen und einen Fingerabdruck des Auftrags. Sie enthält weder den Klartext der Bildbeschreibung noch Medienbytes oder Maskenkoordinaten. Die Medien selbst liegen in der normalen Dateiversionierung. Aufträge bleiben dem Konto zugeordnet, die Oberfläche zeigt alle laufenden Einträge sowie die 50 zuletzt abgeschlossenen. Temporäre Chats unterstützen keine persistente Erzeugung aus dieser Ansicht.

**Betragsprüfung und Stopp.** Bei einer geänderten Kontingentwarnung oder einem neuen Projektstand muss ein ausstehender Plan erneut bestätigt werden. Vor dem ersten Versand prüft Chatbob die aktuellen Grenzen in einer Transaktion und ersetzt dabei die eigene Reservierung. Ein bereits ausgeschöpftes Speicherlimit sperrt den Auftrag vor dem Versand. Die tatsächliche Dateigröße steht erst beim Speichern fest.

| Anzeige | Bedeutung |
| --- | --- |
| Reserviert | Der aktive Auftrag belegt Kontingent. |
| Vor dem Versand gestoppt | Die Reservierung wurde freigegeben. |
| Dienst hat den Abbruch bestätigt | Der Dienst meldete `cancelled` oder `canceled` und, falls enthalten, die passende Auftragskennung. Die Abrechnung kann trotzdem anfallen. |
| Nur lokal gestoppt | Es fehlt eine passende Bestätigung, etwa bei synchronen Diensten, fehlender Abbruchfunktion oder entzogenem Zugriff. Chatbob speichert kein Ergebnis. Beim Dienst können weitere Kosten entstehen. |

Eine noch unklare Stornierung zeigt die Oberfläche zunächst als laufende Prüfung. Die Abbruchanfrage hat ein eigenes Zeitlimit von vier Sekunden. Nach begonnenem Versand zählt die Schätzung weiterhin zum Kontingent. Die Anwendung erzeugt keinen erneuten Auftrag.

## Testumfang

```sh
uv run --offline --frozen python -m pytest -q tests/test_media.py tests/test_media_review.py
node node_modules/@playwright/test/cli.js test --config tests/media/playwright.config.ts media.spec.ts media_review.spec.ts
```

Die Prüfungen verwenden ausschließlich temporäre Testkonten, Loopback-HTTP-Dienste und selbst erzeugte synthetische Fixtures. Einfarbige Raster, ein stummes schwarzes MP4-Einzelbild und PCM-Stille belegen die Übertragungs- und Wiedergabewege. Die Tests ersetzen Kamera und Bildschirm vollständig durch virtuelle Canvas-Streams. Browserzugriff auf echte Geräte, externer Modellversand, akustische Qualität und Bildqualität eines echten Generators sind nicht Gegenstand der Prüfung.

Im Prüflauf am 28.12.2026 bestanden dreizehn API- und acht Browserprüfungen. Dabei wurden auch der Vergleich mit einer Originalversion, die Maskentransparenz, der tatsächliche MP4- und WAV-Metadatenabruf im Browser, die Bindung der Preisfreigabe, der Abbruch beim Anbieter, der Entzug des Medienrechts und Änderungen der Verbindung während der Bearbeitung sowie die Stopp-Schaltfläche bei 600 × 320 CSS-Pixeln überprüft.

Am 29.12.2026 bestanden 25 gezielte API-Prüfungen zur Erzeugung sowie sieben Chromium-Abläufe auf den lokalen Ports 18737 und 18738. Die Gegenstelle lieferte PNG- und WebP-Raster, MP4 und PCM-Stille. Zusätzlich geprüft wurden die Korrektur einzelner Markierungen, eine separat freigegebene WebP-Variante, ein lokaler Bildvergleich bei 390 × 844 CSS-Pixeln, eine beim Prüfen geänderte Beschreibung und ein laufendes Video mit 37 Prozent Fortschritt und bestätigtem Abbruch. Die API-Prüfungen deckten außerdem abgelehnte und falsch zugeordnete Stornos, entzogene Dateifreigaben, geänderte Limits in der Warteschlange und das Blockieren synthetischer Zugangsdaten in Anbieterrückgaben ab.

### Medienzeitleiste lokal testen

Für die folgende Prüfung müssen FFmpeg und die Playwright-Browser lokal installiert sein und das Office-Image `chatbob-office:local` bereits auf dem Rechner vorliegen. Die OCR-Prüfung verwendet ausschließlich kurzlebige, netzlose Container. Die Browserprüfung nutzt die gleichen lokalen Ports 18460 bis 18462 wie die [Barrierefreiheitsprüfung](ACCESSIBILITY.md). Beide nacheinander starten.

```powershell
$env:CHATBOB_AV_OCR_TEST = '1'
uv run --offline --frozen python -m pytest -q tests/test_av.py tests/test_av_ocr.py
.\node_modules\.bin\playwright.cmd test --config tests/av_checks/config.ts --reporter=list
```

Am 29.12.2026 bestanden 20 API- und zwei zusätzliche Browserprüfungen der Zeitleiste. Die [synthetische WebM-Datei](../tests/av_checks/fixture.py) enthält Stille und zwei unterschiedliche Texteinblendungen. FFmpeg und Tesseract erkannten in den Standbildern die Zahlen 4711 und 385. Der [Browserablauf](../tests/av_checks/timeline.spec.ts) prüft die ausdrückliche Übernahme, Suche, Medienquellen im Chat, Rücksprung zur vierten Sekunde sowie mobil die drei Spuren, Untertitel, VTT-Download, Wiedergabepause und Abbruch einer verspäteten Vorschau. Die Antwort des Chatmodells, Bildbeschreibung und Spracherkennung stammen dabei aus lokalen Testdiensten.

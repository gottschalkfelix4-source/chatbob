# Bedienung und Barrierefreiheit

## Tastatur

Die Übersicht öffnet sich im Profilmenü über **Tastenkürzel** oder mit **Strg + /**. Auf einem Mac übernimmt die Befehlstaste die allgemeinen Strg-Kürzel. Die Senden-Taste in der Übersicht berücksichtigt die persönliche Einstellung.

| Aktion | Tastatur |
| --- | --- |
| Seitenleiste überspringen | Am Seitenanfang Tab drücken und **Zum Hauptinhalt** mit Enter wählen |
| Zur Nachricht im sichtbaren Chat | Umschalt + Esc |
| Suchen | Strg + K |
| Neuer Chat | Strg + Umschalt + O |
| Dialog oder mobile Navigation verlassen | Esc |
| Nächste oder vorherige Schaltfläche | Tab oder Umschalt + Tab |
| Menü oder Suchergebnisse durchgehen | Pfeil hoch oder runter |
| Nachricht senden | Enter oder je nach Einstellung Strg + Enter |
| Neue Zeile | Umschalt + Enter |
| Sprechtaste | Leertaste oder Enter gedrückt halten, dann loslassen |
| Aufteilung von Chat und Datei | Trennlinie mit Tab fokussieren, mit Pfeil links oder rechts verschieben, mit Umschalt größere Schritte, mit Pos1 zurücksetzen |
| Geöffnete Dateien | Pfeil links oder rechts zum Wechseln, Pos1 und Ende für den ersten und letzten Reiter, Entf zum Schließen |
| Tabellenzelle ändern | Mit den Pfeiltasten wählen, F2 oder Enter drücken, Wert ändern und mit Enter übernehmen |
| Zellbereich, ganze Zeile oder ganze Spalte markieren | Umschalt + Pfeiltasten, Umschalt + Leertaste oder Strg + Leertaste |

Die aktive Seite ist in der Navigation markiert. In der schmalen Ansicht springt der Fokus beim Öffnen auf **Navigation schließen**. Tab und Umschalt + Tab bleiben in der offenen Navigation. Mit Esc kommt man zum Auslöser zurück. Bei geringer Bildschirmhöhe lässt sich die komplette Leiste einschließlich des Profilmenüs scrollen.

Ein Dialog stellt den Fokus auf den Auslöser zurück. Bei Menüeinträgen ist das die zugehörige Menüschaltfläche. Beim Wechsel in die Einstellungen geht es direkt in den Hauptinhalt. Globale Tastenkürzel wechseln während eines offenen Dialogs den Chat nicht. Ein abgelehnter Anmeldeversuch führt zurück zum Passwort oder zweiten Faktor und verknüpft die Fehlermeldung mit dem Eingabefeld.

## Status und Fehler

Bei einem gesperrten Chat bleibt **Erneut versuchen** während der Prüfung an derselben Stelle und lässt sich erst nach der Antwort wieder auslösen. **Navigation öffnen** und **Neuer Chat** bleiben nutzbar. Die [Tastaturprüfung](../tests/accessibility/keyboard.spec.ts) hält die zweite Antwort an, bewegt den Fokus auf die Navigation und lässt anschließend eine weitere Absage eintreffen. Enter öffnet die Leiste und Esc führt zum Auslöser zurück.

- Beim Laden eines Chats wird ein kurzer Status für Bedienhilfen bereitgestellt. Kommt keine Freigabe für den Chat zustande, bleiben **Erneut versuchen**, **Neuer Chat** und die mobile Navigation erreichbar.
- Bei einer Offline-Meldung des Browsers erscheint ein Hinweis. Der anschließende Online-Hinweis bezieht sich auf den Browser. Ob der Server wieder erreichbar ist, zeigt der nächste tatsächliche Abruf.
- Antwortphasen und der Abschluss werden zusammengefasst. Fertige Antworten, Abbrüche und Fehler erhalten unterschiedliche Meldungen. Im Sprachchat wird der Sprech- oder Aufnahmezustand gemeldet. Die fortlaufenden Untertitel bleiben lesbar, lösen aber keine automatische Ansage jedes Textfragments aus.
- Die Dauer einer abgeschlossenen Aktivität gehört zum Namen der Schaltfläche. Mit aktivierter Option **Bewegung reduzieren** bleibt die Statusbeschriftung sichtbar, die Animation ruht.

Die [Prüfung der Dateiansicht](PANELS.md) deckt zusätzlich Dateireiter, das erneute Öffnen älterer Versionen und die Leseposition beim Wechsel der Ansicht ab.

## Anmeldung und Browser mit Orca

Am 30. Dezember 2026 lief [Orca](https://help.gnome.org/orca/) 48.1 mit Firefox ESR 153.9.0 auf einem virtuellen Linux-Desktop. In der ersten Prüfung las Orca die Passwortbeschriftung zusammen mit „Passwort anzeigen“ vor. Nun sind beide Bedienelemente getrennt beschriftet. Der [Anmeldetest](../tests/accessibility/auth.spec.ts) prüft den zugänglichen Namen vor und nach dem Einblenden, die Mindestlänge beim Zurücksetzen und die Zuordnung einer Fehlermeldung.

Der [Screenreader-Test](../tests/screenreader/verify.py) prüft die tatsächlichen Ausgabetexte von Orca. Er verwendet Tab und Eingabetasten sowie die Aktionsschnittstelle AT-SPI. Das Testkonto öffnet das lokale Museum, wählt den Benutzernamen und das Passwort, löst eine Formularanfrage aus, lehnt sie ab und beendet die Sitzung. Der Screenreader meldete die E-Mail-Adresse, das Passwortfeld, **Abruf prüfen**, **Text für das gewählte Feld**, **Geschützte Eingabe** und **Übertragung prüfen**. In der erfassten Ausgabe stand keines der beiden Testpasswörter im Klartext.

Für den Test in einer frischen Arbeitskopie mit einem freien Compose-Projektnamen werden Docker mit Linux-Containern auf x86-64 und eine [funktionsfähige Chromium-Sandbox](BROWSER.md#einrichtung-mit-docker-compose) benötigt. Beim Build werden unter anderem Firefox und Orca geladen. Die Testdienste laufen ohne veröffentlichte Ports oder Zugang zum Internet. Es stehen nur das virtuelle Display und ein stummer Audioausgang bereit. Die Anmeldungen und das Orca-Protokoll bleiben im temporären Dateisystem der Testcontainer.

```bash
reader=(docker compose -p chatbob-reader-proof --env-file deploy/preview.env -f compose.yaml -f tests/screenreader/compose.yaml --profile browser)
"${reader[@]}" build app browser reader
"${reader[@]}" up -d --wait --no-build browser reader-site
"${reader[@]}" run -T --no-deps --rm reader
"${reader[@]}" down
```

Dieser Lauf prüft gezielt die Ansagen und Bedienelemente der Anmeldung. Ein manueller Hörtest, VoiceOver und TalkBack auf einem Telefon, NVDA unter Windows sowie die Barrierefreiheit beliebiger externer Seiten sind gesondert zu prüfen.

## Lokale Prüfung

Projektabhängigkeiten und die Playwright-Browser Chromium, WebKit und Firefox müssen lokal vorhanden sein. Vom Projektverzeichnis aus ausführen.

```powershell
.\node_modules\.bin\playwright.cmd test --config tests/accessibility/config.ts --reporter=list
```

Der [Testaufbau](../tests/accessibility/config.ts) verwendet ein temporäres Datenverzeichnis, synthetische Konten und ein lokales Gegenstück zum Modelldienst. Er belegt nur die Loopback-Ports 18460 bis 18462 und verweigert die Wiederverwendung einer bestehenden Installation. Protokolle und Screenshots liegen im ignorierten Verzeichnis `.local/accessible-ui`.

Am 29.12.2026 bestanden alle zehn Prüffälle. In 21 geprüften Ansichten meldete Axe bei den ausgewählten WCAG-Regeln der Stufen A und AA keinen Verstoß. Der Test wartet kurze Einblendungen ab und misst den vollständig dargestellten Zustand. Bewegungsreduktion und erzwungene Systemfarben werden separat geprüft.

| Prüfung | Umfang |
| --- | --- |
| [Anmeldung](../tests/accessibility/auth.spec.ts) | Simulierte HTTP-Fehler 503, 401 und 428, Wiederholung, Passwortanzeige, zweiter Faktor und Fokus mit Tastatur |
| [Hauptansichten](../tests/accessibility/audit.spec.ts) | Anmeldung, leerer und befüllter Chat, Suche, Bibliothek, Projekte, Aufgaben, Entdecken, Verwaltung und Navigation bei 320 × 480 CSS-Pixeln |
| [Tastatur und Status](../tests/accessibility/keyboard.spec.ts) | Hauptinhalt, Hilfe, Dialogrückkehr, Einstellung zum Senden, Dunkelmodus, reduzierte Bewegung, Offline- und Online-Ereignis, verzögerter Chat mit Zugriff verweigert. Bei 120 gestreamten Abschnitten wurde der Abschluss genau einmal gemeldet und kein Abschnitt in die Live-Region übernommen. |
| [Mobile Bedienung](../tests/accessibility/mobile.spec.ts) | Fokus und Größenwechsel ab 320 × 320. WebKit mit Touch bei 375 × 812, verringerter Höhe 375 × 370 und 320 × 480. Modellwahl, fehlender Sprachdienst, Nachricht, Aufgaben und Verwaltung. |
| [Tabelle und Kontrast](../tests/accessibility/sheet.spec.ts) | Firefox mit Tastatur, Trennlinie bei 55, 53 und wieder 55 Prozent Dateibreite, Zelländerung und Rücknahme. Chromium mit erzwungenen Systemfarben und sichtbarem Fokus nach Schließen der Suche. |
| [Browserzoom](../tests/zoom/zoom.spec.ts) | Chromium mit echtem 200-%-Zoom über eine lokale Test-Erweiterung. Der sichtbare Bereich wechselte von 1418 × 802 auf 709 × 401 CSS-Pixel. Modellwahl, Chat, Zelländerung mit Rücknahme, Tabellenwerkzeuge, Verwaltung und Gruppenrechte. |

Die automatisierten Prüfungen erfassen DOM, zugängliche Namen, Fokus, Bedienung und sichtbare Grenzen. Die mobile Tastatur wird durch eine kleinere verfügbare Fläche simuliert. Die Playwright-Läufe vom 29. Dezember verwendeten weder ein physisches Telefon noch ein echtes Mikrofon oder eine Vorlesesoftware. Die separate Orca-Prüfung vom 30. Dezember ergänzt die Anmeldung. Eine vollständige manuelle Prüfung aller Ansichten und ihrer Zustände mit VoiceOver, NVDA oder TalkBack steht noch aus. Aus dem Ergebnis lässt sich keine vollständige WCAG-Konformität ableiten.

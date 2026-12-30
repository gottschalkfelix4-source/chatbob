# Browser-Arbeitsbereich

Unter **Entdecken → Browser** stehen zwei Arbeitsweisen zur Verfügung. **Lesen** eignet sich für Quellenvergleiche und lokale Entwürfe. **Interaktiv** öffnet eine Website in einem eigenen, leeren Chromium-Profil. Der Browser bleibt unter persönlicher Kontrolle. Kein Chatmodell bedient die Seite oder entscheidet über eine Freigabe.

Für beide Modi braucht das Konto die Rechte Web und Recherche. Bei **Nur lokal**, **Nur Projektwissen** und in temporären Chats bleibt der Zugriff gesperrt. Die Verwaltung gibt öffentliche Hostnamen einzeln frei. Eine Änderung der Liste beendet laufende Sitzungen der Instanz. Unterdomains benötigen eigene Einträge. Neue Instanzen starten mit leerer Liste. Frühere Lesefreigaben erlauben weiterhin nur Lesen.

## Interaktiv anmelden

1. **Einmalig einrichten.** Den optionalen Browserdienst mit der [Unraid-Anleitung](UNRAID.md#interaktiven-browser-einrichten) oder den Befehlen unten starten. Chatbob über HTTPS oder lokal über `localhost` bzw. `127.0.0.1` öffnen. Unter **Erlaubte Ziele verwalten** einen exakten Hostnamen ohne Pfad oder Protokoll eintragen, im Abschnitt **Interaktive Anmeldung erlauben** bei diesem Host ein Häkchen setzen und speichern.
2. **Interaktiv** wählen. Die gewünschte HTTPS-Adresse eintragen oder eine freigegebene Domain anklicken. Die erste Vorschau enthält das Ziel. **Einmal abrufen** lädt die Seite. Jede Weiterleitung benötigt eine eigene Freigabe. Die Adresse oberhalb der Seite zeigt den gebundenen Host. Die dargestellte Seite selbst kann irreführende Angaben enthalten.
3. **Anmelden.** Ein Feld auf der Seite anklicken oder mit **Nächstes Feld** und **Vorheriges Feld** auswählen. Text im Eingabefeld über der Ansicht schreiben und **Einsetzen** drücken. Bei erkannten Passwortfeldern erscheint **Geschützte Eingabe**. Wenn ein Passwort im Klartext erscheinen würde, abbrechen und das Ziel prüfen. Die Schaltfläche **Enter** oder die Schaltfläche auf der Seite löst die Anfrage aus.
4. **Versand prüfen.** Vor einem POST siehst du die Adresse, Datentyp, Größe, erkennbare Feldnamen und einen Hinweis auf mitgesendete Cookies oder Anmeldeheader. Die Feldwerte des POST-Textes sind ausgeblendet. Mit **Einmal senden** erlaubst du genau diese Anfrage. **Ablehnen** verwirft sie. GET-Anfragen können ebenfalls Daten in der Adresse übertragen und beim Empfänger eine Änderung auslösen. Bis zu acht einzeln aufgelistete Seitenressourcen lassen sich gemeinsam laden. Die Nummern auf der Schaltfläche benennen die betroffenen Zeilen.
5. **Weiterarbeiten.** Im Verlauf vor- und zurückgehen, den Inhalt über die Pfeile scrollen und mit **Vergrößern** die Ansicht ausfüllen. Escape kehrt zur normalen Größe zurück. **Sichtbare Texte und Bedienelemente** bietet einen vereinfachten Tastaturzugang zum sichtbaren Teil der Seite.
6. **Beenden.** Eine Pause verdeckt die Seite und verwirft offene Freigaben. Der Wechsel zu einem anderen Tab löst ebenfalls eine Pause aus. **Sitzung beenden** verwirft das lokale Browserprofil. Bei Bedarf vorher die Abmeldefunktion der Zielseite verwenden. Eine dort bestehende Sitzung kann serverseitig weiterlaufen.

[Anmeldefelder](screens/browser/login-1440.png) · [Versandprüfung auf dem Smartphone](screens/browser/approval-360.png) · [Ansicht nach Anmeldung](screens/browser/profile-1440.png). Die Bilder zeigen eine lokale Testseite mit erfundenem Konto.

### Einrichtung mit Docker Compose

Im Projektordner mit Linux-Containern auf x86-64 ausführen. Docker und der Host müssen die Chromium-Sandbox mit User-Namespaces unterstützen.

```sh
docker compose --profile browser up -d --wait --build
docker compose --profile browser ps
docker compose --profile browser exec -T browser node browser_worker.mjs health
```

Bei Nutzung der veröffentlichten Images `CHATBOB_IMAGE`, `CHATBOB_OFFICE_IMAGE` und `CHATBOB_BROWSER_IMAGE` wie in [.env.example](../.env.example) auf denselben Versionsstand setzen. Mit `docker compose --profile browser pull app office browser` laden und mit `docker compose --profile browser up -d --no-build --wait` starten. Zum Anhalten des Browserdienstes genügt `docker compose --profile browser stop browser`. Unter Windows startet `.\Vorschau-Chatbob.ps1 -MitBrowser` die [getrennte Vorschau](../README.md#getrennte-vorschau-unter-windows).

### Welche Daten verlassen den Server?

**Nur vertraute Instanzen und Ziele verwenden.** Die Verbindung zum Chatbob-Server und die Verbindung vom Server zur Zielseite sind getrennt. Chatbob überträgt Eingaben zum Browserdienst. Skripte der geöffneten Website können eingesetzten Text bereits dort lesen. Vor der Weitergabe an das externe Ziel erscheint die Freigabe. Die Seite bestimmt ihre Feldnamen, Adressen und Inhalte selbst. Eine Vorschau ist keine Bestätigung der Absichten der Website. Es gibt keine Garantie für das Verhalten von Browsererweiterungen, Passwortmanagern oder der Zielseite.

- Chromium läuft ohne eigenes Netzwerk, Port oder Zugriff auf die Datenablage der Web-App. Ein Unix-Socket verbindet beide Dienste. Der Webserver prüft Benutzer, Anmeldesitzung, Rechte, Kontext, Domain, DNS und Kontingent. Er übermittelt die bestätigte Anfrage per HTTPS an die geprüfte Adresse. Der Empfänger sieht die IP des Servers. Die Web-App sendet keine eigenen Chatbob-Cookies oder Modellschlüssel mit.
- Jede interaktive Sitzung erhält einen eigenen Prozess mit frischem Profil. Cookies und Website-Speicher bleiben auf dieses Profil beschränkt. Bild, Eingaben, Formulardaten und Seitenverlauf werden nicht als Chat oder Datei abgelegt. Das Protokoll erfasst unter anderem Beginn, Methode, Ergebnis und Dauer. Die Domänenliste bleibt in den Einstellungen gespeichert.
- **Zeit und Umfang** sind auf drei gleichzeitige Profile pro Instanz, 20 Minuten je Sitzung und fünf Minuten ohne Bedienung begrenzt. Es gelten bis zu 96 Aufrufe, 24 MiB insgesamt, 2 MiB pro Antwort und 48 KiB pro Versand. Eine Vorschau gilt höchstens 85 Sekunden. Bei Kontaktverlust kann ein Profil früher enden. Bei unklarer Übertragung zuerst beim Ziel nachsehen. Chatbob wiederholt ein bestätigtes Formular nicht automatisch.
- **Grenzen.** Eine öffentliche HTTPS-Domain pro Sitzung auf Port 443. GET und POST für einfache Formulare, JSON und Text. Seiten mit fremden Anmeldediensten, anderen Domains für Skripte, Passkeys, Pop-ups, eingebetteten Frames, WebSockets oder Dateiübertragung können unvollständig bleiben oder nicht funktionieren. Für solche Seiten die geprüfte Adresse im eigenen Browser öffnen. Die Anmeldungen bleiben getrennt.

## Öffentliche Seiten lesen und vergleichen

1. Adresse eintragen oder einen erlaubten Host auswählen. Vor jedem Abruf die bereinigte Zieladresse prüfen und **Einmal abrufen** wählen. Das externe Ziel sieht die IP des Servers sowie Pfad und Suchparameter.
2. Unter **Weiterlesen** die nächste Quelle auswählen. Über den Verlauf zu bereits gelesenen Seiten wechseln. Der Text stammt von externen Seiten und kann unverlässliche Angaben enthalten.
3. Absätze über das Lesezeichen markieren. **Seiten durchsuchen und Belege vergleichen** sucht lokal in allen bisher gelesenen Seiten und zeigt die ersten 40 Treffer. Ein Klick auf eine Fundstelle führt direkt zum Absatz zurück. **Belege speichern** exportiert bei vorhandenem Exportrecht bis zu 36 markierte Absätze mit Seitentitel, URL, UTC-Abrufzeit und Absatznummer. Die Nummer bezieht sich auf die bereinigte Leseansicht.
4. **Notizen und Entwürfe speichern** erzeugt eine eigene Textdatei mit den persönlichen Eingaben. Diese bleiben bis zum Schließen, Ablauf der Sitzung oder Wechsel der Ansicht im Tab. Einzelne Formularentwürfe lassen sich mit **Felder leeren** löschen. Der Belegexport enthält keine Notizen oder Formularwerte.
5. Über **Übernehmen** pausieren und den geprüften Link im eigenen Browser öffnen. Ab dann gelten dessen Sitzung, Cookies und Netzregeln. Anmeldung und Absenden erfolgen dort manuell. Chatbob übernimmt keine Anmeldedaten oder Formulareingaben. Während der Pause blockiert auch der Server weitere Abrufe. **Lesen fortsetzen** prüft die Sitzung erneut und verbraucht keinen Abruf. Die nächste Seite benötigt eine neue Bestätigung.

Die Leseansicht verarbeitet öffentliche HTTPS-Seiten auf Port 443 ohne JavaScript, Cookies, automatische Weiterleitung, externe Bilder oder eingebettete Anwendungen. Sie kann daher unvollständig bleiben. Sie liefert Text und eine Auswahl einfacher Felder. Bei **Nur lokal**, **Nur Projektwissen** und in temporären Chats bleibt der Browser aus. Wechselt die Projektregel während einer laufenden Sitzung, verwirft der Server ausstehende Bestätigungen. Ein hartes Kostenlimit blockiert Anfragen mit unbekannten Kosten.

Eine Lesesitzung läuft nach 20 Minuten ab und erlaubt bis zu zwölf Schritte mit insgesamt höchstens vier MiB. Ein Abruf ist auf 512 KiB begrenzt. Für fehlgeschlagene Abrufe wird die reservierte Größe angerechnet. Nach dem Abbruch können bereits beim Ziel eingetroffene Anfragen nicht zurückgenommen werden.

## Prüfung ohne externe Seiten

Der [Betriebstest](OPERATIONS-TESTS.md#browser-und-benachrichtigungen) verwendet eine lokale HTTPS-Gegenstelle und echte Chromium-Prozesse. Zwei Konten und ein zweites Profil desselben Kontos prüfen getrennte Cookies, lokalen Speicher und Widerruf. [Automatische Tests](../tests/test_browser_live.py) decken unter anderem den Austausch von Freigaben, Leerlauf, Abbruch und Berechtigungswechsel ab.

Der [isolierte Browserlauf](CODE.md#lokale-funktionsprüfung) prüft außerdem zwei Quellen, Belegsuche und Rücksprung zum Absatz, getrennten Textdownload, Löschen lokaler Formularwerte und die serverseitige Wiederaufnahme. Er nutzt synthetische Antworten für das Museum und Archiv. Die Übernahme wird bis zur Darstellung des externen Links geprüft. Der Test öffnet die externe Seite nicht.

`uv run --frozen pytest tests/test_browser_space.py tests/test_workspace_search.py` prüft die Rechte und Sitzung, einmalige Bestätigungen, Kontingente und die getrennte lokale Volltextsuche. Nach `npm run build` prüfen `npx playwright test --config tests/reader.config.ts` und `npx playwright test --config tests/search.config.ts` die Bedienung mit synthetischen Konten, Dateien und zwei lokalen Beispielseiten.

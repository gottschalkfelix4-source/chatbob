# Öffentliche Seiten lesen und vergleichen

Unter **Entdecken → Browser** können Konten mit den Rechten für Web und Recherche Quellen aufrufen. In einer neuen Instanz sind keine Ziele aktiviert. Die Verwaltung gibt einzelne öffentliche Hostnamen frei, etwa `docs.example.org`. Jede Änderung der Liste beendet vorhandene Lesesitzungen. Unterdomains benötigen einen eigenen Eintrag.

1. Adresse eintragen oder einen erlaubten Host auswählen. Vor jedem Abruf die bereinigte Zieladresse prüfen und **Einmal abrufen** wählen. Das externe Ziel sieht die IP des Servers sowie Pfad und Suchparameter.
2. Unter **Weiterlesen** die nächste Quelle auswählen. Über den Verlauf zu bereits gelesenen Seiten wechseln. Der Text stammt von externen Seiten und kann unverlässliche Angaben enthalten.
3. Absätze über das Lesezeichen markieren. **Seiten durchsuchen und Belege vergleichen** sucht lokal in allen bisher gelesenen Seiten und zeigt die ersten 40 Treffer. Ein Klick auf eine Fundstelle führt direkt zum Absatz zurück. **Belege speichern** exportiert bei vorhandenem Exportrecht bis zu 36 markierte Absätze mit Seitentitel, URL, UTC-Abrufzeit und Absatznummer. Die Nummer bezieht sich auf die bereinigte Leseansicht.
4. **Notizen und Entwürfe speichern** erzeugt eine eigene Textdatei mit den persönlichen Eingaben. Diese bleiben bis zum Schließen, Ablauf der Sitzung oder Wechsel der Ansicht im Tab. Einzelne Formularentwürfe lassen sich mit **Felder leeren** löschen. Der Belegexport enthält keine Notizen oder Formularwerte.
5. Über **Übernehmen** pausieren und den geprüften Link im eigenen Browser öffnen. Ab dann gelten dessen Sitzung, Cookies und Netzregeln. Anmeldung und Absenden erfolgen dort manuell. Chatbob übernimmt keine Anmeldedaten oder Formulareingaben. Während der Pause blockiert auch der Server weitere Abrufe. **Lesen fortsetzen** prüft die Sitzung erneut und verbraucht keinen Abruf. Die nächste Seite benötigt eine neue Bestätigung.

Die Leseansicht verarbeitet öffentliche HTTPS-Seiten auf Port 443 ohne JavaScript, Cookies, automatische Weiterleitung, externe Bilder oder eingebettete Anwendungen. Sie kann daher unvollständig bleiben. Sie liefert Text und eine Auswahl einfacher Felder. Bei **Nur lokal**, **Nur Projektwissen** und in temporären Chats bleibt der Browser aus. Wechselt die Projektregel während einer laufenden Sitzung, verwirft der Server ausstehende Bestätigungen. Ein hartes Kostenlimit blockiert Anfragen mit unbekannten Kosten.

Eine Sitzung läuft nach 20 Minuten ab und erlaubt bis zu zwölf Schritte mit insgesamt höchstens vier MiB. Ein Abruf ist auf 512 KiB begrenzt. Für fehlgeschlagene Abrufe wird die reservierte Größe angerechnet. Nach dem Abbruch können bereits beim Ziel eingetroffene Anfragen nicht zurückgenommen werden.

## Prüfung ohne externe Seiten

Der [isolierte Browserlauf](CODE.md#lokale-funktionsprüfung) prüft außerdem zwei Quellen, Belegsuche und Rücksprung zum Absatz, getrennten Textdownload, Löschen lokaler Formularwerte und die serverseitige Wiederaufnahme. Er nutzt synthetische Antworten für das Museum und Archiv. Die Übernahme wird bis zur Darstellung des externen Links geprüft. Der Test öffnet die externe Seite nicht.

`uv run --frozen pytest tests/test_browser_space.py tests/test_workspace_search.py` prüft die Rechte und Sitzung, einmalige Bestätigungen, Kontingente und die getrennte lokale Volltextsuche. Nach `npm run build` prüfen `npx playwright test --config tests/reader.config.ts` und `npx playwright test --config tests/search.config.ts` die Bedienung mit synthetischen Konten, Dateien und zwei lokalen Beispielseiten.

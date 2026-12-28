# Öffentliche Seiten lesen und vergleichen

Unter **Entdecken → Browser** können Konten mit den Rechten für Web und Recherche Quellen aufrufen. In einer neuen Instanz sind keine Ziele aktiviert. Die Verwaltung gibt einzelne öffentliche Hostnamen frei, etwa `docs.example.org`. Jede Änderung der Liste beendet vorhandene Lesesitzungen. Unterdomains benötigen einen eigenen Eintrag.

1. Adresse eintragen oder einen erlaubten Host auswählen. Vor jedem Abruf die bereinigte Zieladresse prüfen und **Einmal abrufen** wählen. Das externe Ziel sieht die IP des Servers sowie Pfad und Suchparameter.
2. Unter **Weiterlesen** die nächste Quelle auswählen. Über den Verlauf zu bereits gelesenen Seiten wechseln. Der Text stammt von externen Seiten und kann unverlässliche Angaben enthalten.
3. Notizen und einfache Formularentwürfe lassen sich als Textdatei speichern. Vor dem Verlassen die benötigten Texte sichern. Die Eingaben bleiben bis zum Schließen oder Wechsel der Ansicht im aktuellen Tab.
4. Über **Übernehmen** pausieren und den geprüften Link im eigenen Browser öffnen. Ab dann gelten dessen Sitzung, Cookies und Netzregeln. Anmeldung und Absenden erfolgen dort manuell. Chatbob übernimmt keine Anmeldedaten oder Formulareingaben.

Die Leseansicht verarbeitet öffentliche HTTPS-Seiten auf Port 443 ohne JavaScript, Cookies, automatische Weiterleitung, externe Bilder oder eingebettete Anwendungen. Sie kann daher unvollständig bleiben. Sie liefert Text und eine Auswahl einfacher Felder. Bei „Nur lokal“ und in temporären Chats bleibt der Browser aus. Ein hartes Kostenlimit blockiert Anfragen mit unbekannten Kosten.

Eine Sitzung läuft nach 20 Minuten ab und erlaubt bis zu zwölf Schritte mit insgesamt höchstens vier MiB. Ein Abruf ist auf 512 KiB begrenzt. Für fehlgeschlagene Abrufe wird die reservierte Größe angerechnet. Nach dem Abbruch können bereits beim Ziel eingetroffene Anfragen nicht zurückgenommen werden.

## Prüfung ohne externe Seiten

`uv run --frozen pytest tests/test_browser_space.py tests/test_workspace_search.py` prüft die Rechte und Sitzung, einmalige Bestätigungen, Kontingente und die getrennte lokale Volltextsuche. Nach `npm run build` prüfen `npx playwright test --config tests/reader.config.ts` und `npx playwright test --config tests/search.config.ts` die Bedienung mit synthetischen Konten, Dateien und zwei lokalen Beispielseiten.

# Sicherheitsstand der Vorschau

Die Anwendung zunächst auf einem vertrauenswürdigen Einzelserver mit kontrolliertem Zugang verwenden. Vor dem Anschluss fremder Benutzer die effektiven Gruppenrechte, Datenziele und Wiederherstellung durchspielen. HTTPS, ein gesondertes Dienstkonto, aktuelle Container und die getrennte Aufbewahrung des Schlüssels sind für den Netzwerkbetrieb wichtig. Siehe [Betriebsanleitung](docs/OPERATIONS.md).

## Stand vom 28. Dezember 2026

`npm audit` meldete keine bekannten Schwachstellen. `pip-audit` meldete [CVE-2026-137940 in Pillow](https://github.com/python-pillow/Pillow/security/advisories/GHSA-rr9w-vmjp-9cg9). Das Advisory nennt 13.1.0 als korrigierte Version. Beim erneuten Auflösen der Abhängigkeiten stand 13.0.0 zur Verfügung. Chatbob ruft die betroffene ImageMath-Division und den betroffenen Modulo-Operator nicht auf. Die Abhängigkeit bleibt bis zum verifizierten Update als offener Befund dokumentiert.

Die Ergebnisse belegen einzelne Kontrollen. Sie ersetzen weder eine unabhängige Prüfung noch eine Freigabe für beliebige vertrauliche Daten. Fehler bitte mit einer synthetischen Beispieldatei, Version und Reproduktionsschritten melden. Keine echten Schlüssel, Nachrichten, Datenbanken, Sicherungen oder Konsolenmitschnitte öffentlich hochladen.

# Sicherheitsstand der Vorschau

Die Anwendung zunächst auf einem vertrauenswürdigen Einzelserver mit kontrolliertem Zugang verwenden. Vor dem Anschluss fremder Benutzer die effektiven Gruppenrechte, Datenziele und Wiederherstellung durchspielen. HTTPS, ein gesondertes Dienstkonto, aktuelle Container und die getrennte Aufbewahrung des Schlüssels sind für den Netzwerkbetrieb wichtig. Siehe [Betriebsanleitung](docs/OPERATIONS.md).

## Interaktiver Browser

Der optionale [Browserdienst](docs/BROWSER.md) führt fremde Seiten in einem eigenen Chromium-Prozess pro Sitzung aus. Er benötigt eine aktive Chromium-Sandbox, das ausgelieferte Seccomp-Profil, keine zusätzlichen Linux-Fähigkeiten und den Netzwerkmodus `none`. Die Web-App kommuniziert über einen Unix-Socket mit dem Dienst. Andere Anwendungen dürfen das Socket-Volume nicht einbinden. Images regelmäßig aktualisieren. Nur exakt benannte, vertrauenswürdige HTTPS-Ziele für die Anmeldung freigeben. Login und Skripte auf unterschiedlichen Hosts bleiben auf getrennte Sitzungen beschränkt.

Chatbob und ein gegebenenfalls vorgeschalteter TLS-Proxy verarbeiten vertrauliche Eingaben und Bildschirmdaten. Keine Anfragekörper oder Antwortinhalte protokollieren. Geschützte Anmeldung über HTTPS oder einen lokalen Zugriff einrichten. Die Website kann jede eingesetzte Eingabe lesen. Freigaben können beim Empfänger wirksame Aktionen auslösen. Geschlossene Profile melden eine bereits aktive Sitzung beim externen Dienst nicht automatisch ab.

## Stand vom 30. Dezember 2026

`npm audit` meldete keine bekannten Schwachstellen. `pip-audit` meldete [CVE-2026-137940 in Pillow](https://github.com/python-pillow/Pillow/security/advisories/GHSA-rr9w-vmjp-9cg9). Das Advisory nennt 13.1.0 als korrigierte Version. Bei der Prüfung am 30. Dezember meldete [PyPI](https://pypi.org/project/pillow/) weiterhin 13.0.0 als neueste verfügbare Version. Chatbob ruft die betroffene ImageMath-Division und den betroffenen Modulo-Operator nicht auf. Die Abhängigkeit bleibt bis zum verifizierten Update als offener Befund dokumentiert.

Die Ergebnisse belegen einzelne Kontrollen. Sie ersetzen weder eine unabhängige Prüfung noch eine Freigabe für beliebige vertrauliche Daten. Fehler bitte mit einer synthetischen Beispieldatei, Version und Reproduktionsschritten melden. Keine echten Schlüssel, Nachrichten, Datenbanken, Sicherungen oder Konsolenmitschnitte öffentlich hochladen.

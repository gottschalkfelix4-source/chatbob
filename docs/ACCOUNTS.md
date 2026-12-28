# Konten aufnehmen, übergeben und entfernen

Unter **Verwaltung → Konten** nach Name oder E-Mail suchen, nach Status und direkter oder geerbter Gruppe filtern und nach letzter Anmeldung, Name, E-Mail oder Verbrauch sortieren. Im Kontomenü stehen **Rechte und Konto**, **Sitzungen beenden**, **Wiederherstellungscode** und **Sperren** beziehungsweise **Reaktivieren** bereit. Lokale Anmeldung und [OpenID Connect](SSO.md) verwenden dieselben Freigaben. Ein vorhandener Identitätsanbieter kann ein Verzeichnis wie LDAP oder Active Directory anbinden. Chatbob selbst enthält keinen LDAP-Client und synchronisiert keine Verzeichnisgruppen.

## Zugang und Rechte

- Unter **Richtlinien** ist bei geschlossener Registrierung nur die administrative Anlage möglich. Im Modus **Einladung** gilt der Einmalcode für genau die angegebene Adresse und höchstens 24 Stunden. Im Modus **Manuelle Freigabe** ist der Einladungscode optional. Wer sich hier ohne Einladung registriert, sieht bis zur Freigabe nur den Status und die Abmeldung.
- Die Administration kann ein Konto direkt mit einem Passwort anlegen oder die Person per Einmalcode einladen. Die Zustellung der Codes erfolgt außerhalb der Anwendung. Die Identität vor der Übergabe prüfen und für jede Person einen geschützten Kanal verwenden.
- Direkte Gruppen erben die Rechte ihrer Eltern. Die Basisgruppe gilt für alle. Ein Gruppenstandard allein gewährt keinen Modellzugriff. Die persönliche Vorschau zeigt nur verwendbare zentrale Modelle samt Freigabeweg. Ein deaktiviertes Modell, ein unzulässiges Ziel, eine fehlende Anbieterfreigabe oder eine gesperrte interne Adresse schließt den Zugriff aus. Persönliche Verbindungen bleiben privat. Beschränkte Startverbindungen werden nur ihrem jeweiligen Eigentümer in dieser Vorschau angezeigt.
- **Sperren**, **Archivieren**, ein Rollenwechsel und **Sitzungen beenden** widerrufen bestehende Sitzungen einschließlich persönlicher API-Schlüssel. Ein reaktiviertes Konto muss sich neu anmelden. Mindestens ein aktives Administratorkonto mit lokalem Passwort muss erhalten bleiben.
- Für kritische Änderungen verlangt der Server eine höchstens zehn Minuten alte Anmeldebestätigung. Vor Änderungen prüft er die aktuelle Sitzung und die Rechte erneut innerhalb der Schreibtransaktion. Nach einer Aufforderung zur Bestätigung gegebenenfalls den Vorgang erneut auslösen.
- Wiederherstellungscodes für lokale Konten sind 15 Minuten gültig. Ein neuer Code ersetzt den vorherigen. Bei eingerichtetem zweitem Faktor ist zusätzlich dessen Wiederherstellungscode erforderlich. Danach den zweiten Faktor neu einrichten. Für ein verknüpftes OIDC-Konto steht die administrative Codeausgabe nicht zur Verfügung.

## CSV-Import

UTF-8-Datei mit höchstens 256 KiB und 200 Datenzeilen verwenden. Zulässig sind die Spalten `email,name` oder `email,name,groups`. Das Trennzeichen kann Komma oder Semikolon sein. Namen bestehender Gruppen mit `|` trennen. Die Zuordnung muss auch unabhängig von Groß- und Kleinschreibung eindeutig sein. Felder mit dem Trennzeichen in doppelte Anführungszeichen setzen. Passwörter, Rollen und mehrzeilige Werte sind ausgeschlossen.

```csv
email,name,groups
anna@example.test,Anna Beispiel,Technik|Redaktion
ben@example.test,Ben Beispiel,
```

1. **CSV-Import** öffnen, Datei laden oder Text einfügen und **Vorschau** wählen. Die Vorschau zeigt je Zeile die erkannten Gruppen und mögliche Konflikte. Doppelte Adressen innerhalb der Datei werden vollständig übersprungen. Vorhandene Konten, offene Einladungen, unbekannte Gruppen und ungültige Zeilen werden ebenfalls ausgelassen.
2. Die zur Anlage vorgesehenen Personen und deren Rechte prüfen. Nur bestätigte Zeilen im Zustand **Bereit** werden gemeinsam angelegt. Die Vorschau gilt fünf Minuten, einmal und nur für dieselbe Sitzung. Ändert sich die Datei, der Gruppenstand oder die Konfliktlage, erneut prüfen.
3. Die neuen Konten haben die Rolle Benutzer und noch kein verwendbares Passwort. Den angezeigten Einmalcode jeweils nur der betreffenden Person übermitteln. Die Codes verschwinden mit dem Schließen des Dialogs und verfallen nach 15 Minuten. Bei Bedarf im Kontomenü einen neuen Code erzeugen.
4. Über **Passwort vergessen?** auf der Anmeldeseite mit E-Mail-Adresse, Wiederherstellungscode und neuem Passwort den Zugang einrichten. Anschließend normal anmelden.

**Konten exportieren** lädt `chatbob-accounts.json` herunter. Enthalten sind Kennung, Name, E-Mail, Rolle, Kontostatus, direkte Gruppen, Erstellungs- und letzter Anmeldezeitpunkt sowie ein Kennzeichen für eine SSO-Verknüpfung. Die Datei enthält personenbezogene Daten und gehört in einen geschützten Speicher. Passwort-Hashes, Sitzungsschlüssel, Identitäten des Anbieters, Codes, private Einstellungen, Chats und Dokumente sind ausgeschlossen. Für eine Wiederherstellung die [verschlüsselte Sicherung](OPERATIONS.md) verwenden.

## Teamdaten übergeben

1. Unter **Übergabe und Löschung** das Quellkonto, **Teamdaten übergeben** und ein aktives Zielkonto auswählen. Das eigene angemeldete Konto ist als Quelle gesperrt. Das Ziel muss bereits über eine benannte Gruppe dauerhaft bearbeiten und herunterladen dürfen. Individuelle Freigaben, die Basisgruppe allein, zeitlich begrenzte Rechte und reine Leserechte genügen nicht.
2. **Auswirkungen prüfen** zeigt Anzahlen, Speicherumfang und ausgeschlossene Objekte. Das Ziel benötigt außerdem die passenden Rechte für Chat, Wissenssammlungen oder Datei-Upload und bei Dateien für Export. Sämtliche verschobenen Dateiversionen zählen beim Prüfen der Speichergrenzen.
3. Alle geeigneten Dateien, Sammlungen, Assistenten, Vorlagen und Projekte wechseln gemeinsam den Besitzer. Für Projekte werden die Zugriffsrechte auf alle enthaltenen Objekte geprüft. Ausdrücklich angelegte [Gruppenräume](TEAM.md) und die Projektnotiz gehören zum entsprechend freigegebenen Projekt. Ein gewöhnlicher Projektchat oder ein unzulässiger Inhalt schließt die Übergabe des Projekts aus. Fremde Objekte behalten ihren Eigentümer. Private Chats, temporäre Daten, Papierkorb, Erinnerungen, Modelle, Verbindungen und alle Schlüssel bleiben beim Quellkonto.
4. Die E-Mail-Adresse des Quellkontos eingeben und bestätigen. Die Vorschau gilt fünf Minuten und ist an die Sitzung und die geprüften Auswirkungen gebunden. Nach Änderungen an Rechten oder betroffenen Daten erneut prüfen. Bestehende Freigaben und Versionsautoren bleiben erhalten. Frühere Eigentümer können daher über eine Gruppenfreigabe weiterhin Zugriff haben. Bei einem Austritt das Konto sperren oder archivieren.
5. Die übernommenen Daten mit dem Zielkonto prüfen und neu sichern. Bei einem Rückgriff auf eine ältere Sicherung verwirft der Abgleich Objekte, deren Eigentümer inzwischen gewechselt hat.

## Ablehnen und endgültig löschen

Ein ausstehender Antrag ohne Inhalte kann unter **Übergabe und Löschung → Ausstehenden Antrag ablehnen** entfernt werden. Für ein bestehendes Konto zuerst benötigte Teamdaten übergeben, dann unter **Rechte und Konto** den Zustand **Archiviert** setzen. Die Archivierung kann rückgängig gemacht werden.

Vor der Löschung laufende Aufträge und Zustellungen abschließen lassen. Projekte mit Objekten anderer Eigentümer müssen zuerst übergeben oder durch die jeweiligen Eigentümer bereinigt werden. Falls das Konto die zentrale Anmeldung, einen aktiven Push-Schlüssel oder den E-Mail-Dienst der Aufgaben verwaltet, diese Konfiguration vorher mit den zuständigen Personen umstellen oder abschalten. Das Abschalten kann andere Konten betreffen.

Unter **Übergabe und Löschung → Archiviertes Konto löschen** die Auswirkungen prüfen. Die Bestätigung mit der betroffenen E-Mail-Adresse entfernt eigene Objekte samt Versionen und Zugangsdaten, persönliche Einstellungen, Sitzungen, Tickets, Faktorinformationen, SSO-Zuordnung, Erinnerungen, Aufgaben, Zustellbindungen und Benachrichtigungen. Dies betrifft auch exklusiv vorkonfigurierte Anbieterzugänge. Dienste mit entfernten Verbindungen neu zuweisen. Modelle anderer Eigentümer, die eine entfernte Verbindung referenzieren, bleiben unbenutzbar. Fremde Aufgaben, deren Quelle wegfällt, stoppen mit Fehlerstatus.

Beiträge in fremden Gesprächen, Versionsautoren, Verbrauchsnachweise und interne Audit-Ereignisse können erhalten bleiben. Für notwendige Verweise verbleibt eine technisch gesperrte Kennung mit dem Namen „Entfernt“, ohne Passwort, persönliche Adresse oder Berechtigungen. Die Verwaltung blendet sie aus. Bei fehlenden Verweisen entfällt der Kontodatensatz ganz. Fremde Kopien, externe Dienste und alte Sicherungen separat behandeln. Nach der Löschung einen aktuellen Rechte- und Löschstand erstellen und auslagern.

## Öffentliche Textlinks

Öffentliche Links sind standardmäßig deaktiviert. Für Teamarbeit innerhalb der Instanz die normale Freigabe an ein Konto oder eine Gruppe verwenden. Ein öffentlicher Textlink ermöglicht lesenden Zugriff ohne Anmeldung für alle Personen mit der vollständigen Adresse.

1. Die [HTTPS-Basisadresse](OPERATIONS.md) mit `CHATBOB_ORIGIN`, `CHATBOB_HTTPS=1` und bei Bedarf `CHATBOB_PREFIX` konfigurieren. Unter **Verwaltung → Richtlinien** die öffentlichen Textlinks einschalten. Ein normales Konto benötigt die Gruppenrechte **Öffentliche Links**, **Teilen**, **Chat und Modelle** und **Export**.
2. Einen eigenen, dauerhaft gespeicherten Einzelchat öffnen. Den gewünschten Zweig auswählen, dann **Teilen → Öffentliche Textlinks** öffnen. Temporäre Chats, Projekte, lokale Bindungen und von der persönlichen Verlaufssuche ausgeschlossene Chats sind gesperrt. Fremde Beiträge, laufende Antworten, Anhänge, Quellen, Werkzeuge, Erinnerungen und Antworten aus privatem Kontext sind ausgeschlossen.
3. Ein bis 25 Textbeiträge mit zusammen höchstens 48.000 Zeichen auswählen. Die Gültigkeit beträgt ab Vorschau eine Stunde, 24 Stunden oder sieben Tage. **Textvorschau prüfen** zeigt den genauen öffentlichen Inhalt. Der Filter entfernt auffällige Zeilen etwa mit Adressen, Zugangskennungen oder URLs. Er erkennt private Angaben in freier Sprache nicht zuverlässig. Vor der Bestätigung den gesamten Text selbst prüfen. Bei Unsicherheit zurück zur Auswahl.
4. Die Bestätigung gilt nur für die geprüfte Fassung, die aktuelle Sitzung und fünf Minuten. Bei Bedarf die Anmeldung erneut bestätigen. Die vollständige Adresse direkt nach der Erstellung kopieren und geschützt weitergeben. Höchstens 50 aktive Links pro Konto sind möglich. Die Adresse wird später nicht erneut angezeigt. Der öffentliche Text enthält weder Kontodaten aus dem Profil noch Ressourcennummern, Titel, Dateien oder aktive Links. Im Quellchat ergänzte Antworten erscheinen nicht automatisch.
5. Unter **Teilen → Öffentliche Textlinks** den betreffenden Link widerrufen. Neue Zugriffe sind danach sofort gesperrt. Geöffnete Ansichten prüfen beim erneuten Anzeigen und etwa alle 15 Sekunden erneut. Bereits gelesene oder kopierte Texte können nicht zurückgeholt werden. Deaktivieren der Instanzrichtlinie widerruft sämtliche Links. Entzug der erforderlichen Gruppenrechte, Sperren des Kontos, lokale Bindung, Verschieben oder Löschen des Chats entziehen ebenfalls den Zugriff. Sicherungen enthalten keine aktiven Links.

Die Adresse trägt das zufällige Zugangsmerkmal im Fragment `#shared/…`. Die öffentliche Seite entfernt es nach dem Laden aus der Adresszeile und sendet es ausschließlich im Inhalt eines gleichursprünglichen POST an `/api/links/open` ohne Sitzungscookies. Nach einem Neuladen benötigt man die ursprüngliche vollständige Adresse. Die Datenbank enthält einen Prüfwert für das Zugangsmerkmal, Verweise auf die ausgewählten Nachrichten und einen Prüfwert für die bestätigte Momentaufnahme. Eine nachträgliche Änderung des freigegebenen Texts führt zu einer ungültigen Freigabe.

## Lokale Prüfung

```sh
uv run --frozen pytest -q tests/test_accounts.py tests/test_accounts_admin.py tests/test_auth.py tests/test_ops_restore.py tests/test_links.py
npm run build
uv run --frozen python -m tests.oidc_browser
```

Die Tests verwenden temporäre Instanzen, lokale Beispieldaten und bei der Browserprobe einen künstlichen HTTPS-Anbieter. Die Browserprobe setzt installiertes Playwright-Chromium voraus. Sie prüft CSV-Vorschau, Konfliktbehandlung, Export, Archivierung, Löschung, zentrale Anmeldung und die Freigabe eines Textausschnitts. Der Testserver prüft beim Einstieg über eine andere lokale Website die tatsächlichen Header und den Widerruf in einem zweiten Browserkontext.

Der [Betriebsprüfbericht](OPERATIONS-TESTS.md) nennt die gemessenen Ergebnisse für Kontenwechsel, Bereinigung, Rechte und Wiederherstellung.

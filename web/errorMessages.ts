// Match only diagnostics produced by Chatbob. Do not send text elsewhere, guess
// at unknown errors or rewrite names, file contents or provider messages.
const english: Record<string, string> = {
  "Für bedingte Formatierung einen Bereich markieren und eine einzelne Zahl mit Vergleich nennen.":
    "For conditional formatting, select a range and specify one comparison with a numeric threshold.",
  "Die vorgeschlagene Regel passt nicht zum Auftrag. Die Datei ist unverändert.":
    "The proposed rule does not match your request. The file is unchanged.",
  "Berechtigung, Bezugsdatei, Ziel, Kontingent oder Zeitplan prüfen.":
    "Check permissions, source file, destination, quota or schedule.",
  "Schwellenwert, Vergleich und Farbe prüfen.":
    "Check the threshold, comparison and colour.",
  "Bedingte Formatierung geändert. Regel erneut öffnen.":
    "Conditional formatting changed. Open the rule again.",
  "Weitere bedingte Formatierungen in Excel prüfen.":
    "Check additional conditional formatting in Excel.",
  "Der Bereich überschneidet sich mit einer Regel. Vorhandene Regel bearbeiten oder einen anderen Bereich wählen.":
    "An existing rule overlaps this range. Edit it or choose a different range.",
  "Zu viele Zellen mit bedingter Formatierung.":
    "Too many cells with conditional formatting.",
  "Zu viele bedingte Formatierungen auf dem Blatt.":
    "Too many rules on this sheet.",
  "Markierung mit Dateiversion auswählen.":
    "Select a location on a saved file version.",
  "Die Datei wurde geändert. Markierung erneut prüfen.":
    "The file has changed. Please check the selection again.",
  "Markierte Stelle nicht verfügbar. Datei öffnen und erneut auswählen.":
    "The selected location is unavailable. Reopen the file and select it again.",
  "Nur neu berechenbare Formeln können auf Änderungen geprüft werden.":
    "Only recalculable formulas can be checked for changes.",
  "Berechtigung, Bezugsdatei, Markierung, Ziel oder Zeitplan prüfen.":
    "Check access, file, selection, destination or schedule.",
  "Bitte die gewünschte Stelle öffnen und markieren.":
    "Open the file and select the target first.",
  "Die genannte Adresse und die Markierung müssen übereinstimmen.":
    "The specified address must match the selection.",
  "Zum Gestalten Zellen, einen Absatz, eine Textstelle in Word oder ein ganzes Folientextfeld markieren.":
    "Select cells, a paragraph, a Word text passage or a full slide text box to format.",
  "Den Wortlaut und die Hervorhebung einer Textstelle nacheinander ändern.":
    "Edit the text and its highlighting in separate steps.",
  "Verbundene Zellen können hier nicht einzeln gestaltet werden.":
    "Merged cells cannot be formatted individually here.",
  "Mindestens eine ausgefüllte Zelle markieren.":
    "Select at least one non-empty cell.",
  "Einen einfachen Absatz oder Text im Dokument markieren.":
    "Select a plain paragraph or text in the document.",
  "Bestehende Hervorhebung in Word prüfen.":
    "Check the existing highlight in Word.",
  "Gestaltung außerhalb der Auswahl verändert":
    "Formatting outside the selection changed",
  "Hervorhebung der Textstelle konnte nicht bestätigt werden":
    "Could not verify the highlighted passage",
  "Angefordertes Design konnte nicht bestätigt werden":
    "Could not verify the requested formatting",
  "Kein Zugriff": "Access denied",
  "Anmeldung erforderlich": "Sign in to continue",
  "Sitzung beendet": "Your session has ended",
  "Browseranmeldung erforderlich": "Sign in through the browser",
  "Bitte Anmeldung erneut bestätigen": "Confirm your sign-in again",
  "Anmeldedaten oder Code ungültig": "Invalid credentials or code",
  "Konto nicht aktiv": "This account is inactive",
  "Konto gewechselt": "Account changed",
  "Konto konnte nicht angelegt werden": "Could not create the account",
  "Code ungültig": "Invalid code",
  "Zweiten Faktor eingeben": "Enter your two-factor authentication code",
  "Zweiter Faktor bereits aktiv":
    "Two-factor authentication is already enabled",
  "Wiederherstellungscode ungültig": "Invalid recovery code",
  "Wiederherstellungscode des zweiten Faktors erforderlich":
    "Enter your two-factor recovery code",
  "Wiederherstellung nicht möglich": "Recovery is unavailable",
  "E-Mail-Adresse prüfen": "Check the email address",
  "Einrichtungscode ungültig": "Invalid setup code",
  "Einrichtung bereits abgeschlossen": "Setup is already complete",
  "Mindestens 12 Zeichen für das Passwort":
    "Use at least 12 characters for the password",
  "Registrierung geschlossen oder Einladung ungültig":
    "Registration is closed or the invitation is invalid",
  "Zu viele Versuche · später erneut anmelden":
    "Too many attempts · try signing in again later",
  "Nur für die Verwaltung": "Administrator access required",
  "Persönlicher API-Schlüssel erforderlich": "A personal API key is required",
  "Einstellung inzwischen geändert. Änderungen verwerfen und aktuellen Stand prüfen.":
    "This setting has changed. Discard your edits and check the latest value.",
  "Einstellungen zu groß": "Settings exceed the size limit",
  "Unbekannte Einstellung": "Unknown setting",
  "Zeitzone prüfen": "Check the time zone",
  "Ungültige Anfrage": "Invalid request",
  "Ursprung prüfen": "Check the request origin",
  "Ungültige Herkunft": "Invalid request origin",
  "Anfrage zu groß": "Request too large",
  "Verarbeitung fehlgeschlagen": "Processing failed",
  "Wert oder Format prüfen": "Check the value or format",
  "Eintrag nicht verfügbar": "Item unavailable",
  "Eintrag nicht vorhanden": "Item not found",
  "Eintrag bereits vorhanden oder noch in Verwendung":
    "This item already exists or is still in use",
  "Eintrag inzwischen geändert": "This item has changed",
  "Konfiguration geändert": "Configuration changed",
  "Freigabe prüfen": "Check sharing permissions",
  "Empfänger unbekannt": "Unknown recipient",
  "Bitte eine einzelne Modellanfrage im Projekt stellen":
    "Send one model request at a time in this project",
  "Erwähnung nicht mehr verfügbar · Mitglied erneut auswählen":
    "Mention unavailable · select the member again",
  "Für eine KI-Erwähnung zuerst Modell und Ziel prüfen":
    "Check the model and destination before mentioning AI",
  "Gruppenchat nicht verfügbar": "Group chat unavailable",
  "Im Gruppenchat beginnt eine Modellanfrage mit @KI und einer Frage":
    "In a group chat, type @KI followed by your question",
  "Im Gruppenchat ein freigegebenes Modell verwenden":
    "Use an approved model in group chat",
  "Privater Kontext im Gruppenchat":
    "Private context cannot be used in a group chat",
  "Nur Leserechte": "Read-only access",
  "Projekt fehlt": "Missing project",
  "Projekt hat sich geändert": "Project changed",
  "Nur eigene, gespeicherte Einzelchats auswählen":
    "Only select your own saved individual chats",
  "Auswahl hat sich geändert. Aktualisiere den Verlauf und prüfe sie erneut.":
    "The selection has changed. Refresh the history and review the selection again.",
  "Projekteinstellungen geändert": "Project settings changed",
  "Projektbezug hat sich geändert": "The project has changed",
  "Projektbezug der Datei hat sich geändert": "The file’s project has changed",
  "Datei gehört nicht mehr zum Projekt":
    "This file is no longer in the project",
  "Nur Eigentümer können Freigaben ändern":
    "Only owners can change sharing permissions",
  "Ziel oder Berechtigungen geändert · Folgen erneut prüfen":
    "Destination or permissions changed · review the impact again",
  "Freigabe abgelaufen": "Approval expired",
  "Freigabevorschau aktualisieren": "Refresh the sharing preview",
  "Löschfolgen zuerst bestätigen":
    "Review and confirm the impact before deleting",
  "Datenziel oder Inhalt geändert · erneut bestätigen":
    "Destination or content changed · confirm again",
  "Nur lokal · dieses Ziel ist ausgeschlossen":
    "Local only · this destination is blocked",
  "Nur lokal · externer Dienst gesperrt":
    "Local only · external service blocked",
  "Nur lokal · dieses Modell darf Daten weiterleiten":
    "Local only · this model can forward data",
  "Nur lokal · Websuche gesperrt": "Local only · web search blocked",
  "Nur lokal · externe Zustellung gesperrt":
    "Local only · external delivery blocked",
  "Externer Versand nicht bestätigt": "External transfer has not been approved",
  "Dienst geändert": "Service changed",
  "Dienst nicht freigegeben": "Service not approved",
  "Dienstmodell deaktiviert": "Service model disabled",
  "Dienstmodell nicht freigegeben": "Service model not approved",
  "Verbindung fehlgeschlagen · Netzwerk und Zertifikat prüfen":
    "Connection failed · check the network and certificate",
  "Verbindung geändert": "Connection changed",
  "Verbindung inzwischen geändert. Erneut öffnen.":
    "The connection has changed. Reopen it.",
  "Verbindung nicht freigegeben": "Connection not approved",
  "Verbindung inzwischen geändert": "The connection has changed",
  "Schlüssel prüfen": "Check the key",
  "Für externe Ziele Schlüssel hinterlegen":
    "Enter a key for external destinations",
  "Nur Basis-URL ohne Anmeldedaten oder Abfrage":
    "Enter a base URL without credentials or a query",
  "DNS-Auflösung fehlgeschlagen": "DNS lookup failed",
  "Ungültige Adresse": "Invalid address",
  "Interne Ziele in der Verwaltung freigeben":
    "Approve internal destinations in administration",
  "Externe Ziele erfordern HTTPS auf Port 443 oder 8443":
    "External destinations require HTTPS on port 443 or 8443",
  "Ziel nicht zulässig": "Destination not allowed",
  "Ziel außerhalb des erlaubten Netzes":
    "Destination outside the allowed network",
  "Anfrage abgelehnt · Parameter und Kontext prüfen":
    "Request rejected · check the parameters and context",
  "Zugangsdaten ungültig · Schlüssel in Verbindungen prüfen":
    "Invalid credentials · check the key in Connections",
  "Anbieter verweigert Zugriff": "Provider denied access",
  "Route oder Modell unbekannt": "Unknown route or model",
  "Methode nicht unterstützt": "Unsupported method",
  Zeitüberschreitung: "Request timed out",
  "Kontext oder Datei zu groß": "Context or file too large",
  "Anbieter erwartet andere Parameter":
    "The provider expects different parameters",
  "Kapazitätsgrenze erreicht · später erneut versuchen":
    "Capacity reached · try again later",
  "Gateway nicht erreichbar": "Gateway unreachable",
  "Dienst derzeit nicht verfügbar": "Service currently unavailable",
  "Weiterleitung blockiert": "Redirect blocked",
  Anbieterfehler: "Provider error",
  "Anbieter geändert": "Provider changed",
  "Anbieterantwort zu groß": "Provider response too large",
  "Anbieter lieferte keinen Text": "The provider returned no text",
  "Warteschlange voll · später erneut versuchen":
    "Queue full · try again later",
  "Zeitüberschreitung beim Anbieter · Gesamtlaufzeit der Verbindung prüfen.":
    "Provider timed out · check the connection’s total timeout.",
  "Zeitüberschreitung beim Verbindungsaufbau · Dienst prüfen und erneut versuchen.":
    "Connection timed out · check the service and try again.",
  "Zeitüberschreitung beim Warten auf weitere Daten vom Anbieter · Lesefrist prüfen.":
    "Timed out waiting for more data from the provider · check the read timeout.",
  "Modell nicht zugelassen": "Model not allowed",
  "Modell geändert": "Model changed",
  "Modell inzwischen geändert": "The model has changed",
  "Modell inzwischen geändert. Erneut öffnen.":
    "The model has changed. Reopen it.",
  "Modell oder Verbindung nicht freigegeben":
    "Model or connection not approved",
  "Modell oder Verbindung geändert · erneut auswählen":
    "Model or connection changed · select again",
  "Modell hat keinen sichtbaren Text geliefert":
    "The model returned no visible text",
  "Modell doppelt gewählt": "The same model was selected twice",
  "Modellauswahl prüfen": "Check the model selection",
  "Modellparameter prüfen": "Check model parameters",
  "Manuelle Fähigkeit begründen": "Explain the manual capability setting",
  "Parameter im Modellprofil nicht freigegeben":
    "A parameter is not enabled for this model",
  "Ausgabefeld vom Anbieter nicht unterstützt · Modellprofil prüfen":
    "Output field not supported by the provider · check the model profile",
  "Ausgabefeld nur für Chat Completions":
    "This output field requires Chat Completions",
  "Textausgabe nicht unterstützt · Modellprofil prüfen":
    "Text output not supported · check the model profile",
  "Ausgabelimit bei Modelltest erreicht · Antwort unvollständig":
    "Output limit reached during the model test · incomplete response",
  "Denkaufwand vom Anbieter nicht unterstützt · Modellprofil oder Einstellung prüfen":
    "The provider does not support reasoning effort · check the model profile or setting",
  "Bildfähiges Chat-Modell erforderlich":
    "A chat model with image support is required",
  "Bild ohne OCR · bitte ein geprüftes Bildmodell oder Texterkennung wählen":
    "No OCR text · select a verified vision model or text recognition",
  "Nachricht fehlt": "Message missing",
  "Antwort läuft noch": "Response still in progress",
  "Antwort zu groß": "Response too large",
  "Auftrag nicht verfügbar": "Job unavailable",
  "Auftrag nicht mehr aktiv": "Job no longer active",
  Abgebrochen: "Cancelled",
  "Zweig auswählen": "Select a branch",
  "Zweig nicht vorhanden": "Branch not found",
  "Ungültiger Zweig": "Invalid branch",
  "Quelle fehlt": "Source missing",
  "Private Quelle nicht verfügbar": "Private source unavailable",
  "Verlaufsquelle nicht mehr verfügbar": "History source no longer available",
  "Wissenssammlung geändert · bitte erneut auswählen":
    "Knowledge collection changed · select it again",
  "Diese frühere Frage ist vom Modellkontext ausgeschlossen. Neue Frage eingeben.":
    "This earlier question is excluded from the model context. Enter a new question.",
  "Die Textstelle gehört zu einer älteren Version. Bitte erneut markieren oder den Bezug entfernen.":
    "The excerpt is from an older version. Select it again or remove the reference.",
  "Ein anderes Fenster hat diesen Chatentwurf geändert.":
    "Another window has changed this chat draft.",
  "Ein anderes Fenster hat diesen Entwurf geändert. Separat speichern oder neu laden.":
    "Another window has changed this draft. Save a separate copy or reload.",
  "Vorhandenen Entwurf vor dem Speichern zusammenführen oder verwerfen.":
    "Merge or discard the existing draft before saving.",
  "Entwurf nicht verfügbar": "Draft unavailable",
  "Entwurf zu groß": "Draft too large",
  "Veralteter Entwurf": "Outdated draft",
  "Entwurf in einem anderen Fenster geändert · neu laden":
    "Draft changed in another window · reload it",
  "Entwurf in einem anderen Fenster geändert · neu laden oder separate Kopie anlegen":
    "Draft changed in another window · reload or save a separate copy",
  "Für einen Änderungsvorschlag eine Datei auswählen":
    "Select a file for the proposed change",
  "Höchstens 50 Dokumente auswählen": "Select up to 50 documents",
  "Dateiauswahl prüfen": "Check the file selection",
  "Keine lesbaren Inhalte · Datei aufbereiten":
    "No readable content · process the file",
  "Datei geändert": "File changed",
  "Datei zwischenzeitlich geändert": "This file has changed",
  "Dateiname fehlt": "File name missing",
  "Dateinamen prüfen": "Check the file name",
  "Dateiendung beibehalten": "Keep the original file extension",
  "Dateiversion fehlt": "File version missing",
  "Dateiversion nicht verfügbar": "File version unavailable",
  "Vorschau nicht verfügbar": "Preview unavailable",
  "Vorschlag nicht verfügbar": "Proposal unavailable",
  "Vorschlag erledigt oder überholt": "Proposal completed or outdated",
  "Kontowechsel · Datei erneut öffnen": "Account changed · reopen the file",
  "Konto gewechselt · Upload neu starten":
    "Account changed · restart the upload",
  "Nur Bilder oder PDF": "Images or PDFs only",
  "Leere Datei oder größer als 32 MiB": "File is empty or larger than 32 MiB",
  "Makros oder Dateiformat nicht unterstützt":
    "Macros or file format not supported",
  "Datei beschädigt oder geschützt": "File is damaged or protected",
  "Geschützte Office-Datei · vor dem Import lokal entsperren":
    "Protected Office file · unlock it locally before importing",
  "Geschützte Office-Datei · lokal entsperren":
    "Protected Office file · unlock it locally",
  "Geschütztes Dokument · lokal entsperren":
    "Protected document · unlock it locally",
  "Format und Signatur stimmen nicht überein":
    "The file format and signature do not match",
  "Office-Datei beschädigt": "Damaged Office file",
  "PDF beschädigt": "Damaged PDF",
  "Bild zu groß": "Image too large",
  "Bild beschädigt oder zu groß": "Image damaged or too large",
  "Keine unterstützte Textdatei": "Unsupported text file",
  "Arbeitsmappe geschützt": "Protected workbook",
  "Arbeitsmappe zu groß": "Workbook too large",
  "Blatt geschützt": "Protected sheet",
  "Blatt nicht gefunden": "Sheet not found",
  "Blattname ungültig oder bereits vergeben":
    "Sheet name invalid or already taken",
  "Bereich zu groß": "Range too large",
  "Bis 50.000 Zeilen und 512 Spalten im Raster":
    "The grid supports up to 50,000 rows and 512 columns",
  "Höchstens 50.000 Zeilen, 512 Spalten und 80.000 Werte":
    "Maximum of 50,000 rows, 512 columns and 80,000 values",
  "Bis zu 16 Einfügungen pro Version. Bitte zuerst speichern.":
    "Up to 16 insertions per version. Save before inserting more.",
  "Verbundene Zelle": "Merged cell",
  "Ungültige Zahl": "Invalid number",
  "Ungültiger Zellwert": "Invalid cell value",
  "Zelle ist bereits belegt": "Cell already in use",
  "Die Spalte ist bereits belegt": "Column already in use",
  "Einzelne Zelle als Ziel wählen": "Select a single target cell",
  "Mindestens zwei Datenzeilen zum Sortieren markieren":
    "Select at least two data rows to sort",
  "Für eine Sortierung die vollständigen gefilterten Zeilen markieren":
    "Select complete filtered rows to sort",
  "Diagrammbereich mit Kopfzeile und zwei Spalten wählen":
    "Select a chart range with headers and two columns",
  "Formeln, Diagramme oder Verbünde vorhanden · Strukturänderung in Office vornehmen":
    "Formulas, charts or merged cells are present · make structural changes in Office",
  "Anführungszeichen, Trennzeichen oder Feldlänge prüfen":
    "Check quotation marks, delimiter and field length",
  "Importoptionen prüfen": "Check import options",
  "Spaltentypen passen nicht zur Tabelle":
    "Column types do not match the table",
  "Datentypen prüfen": "Check data types",
  "Dezimalzeichen prüfen": "Check the decimal mark",
  "Trennzeichen prüfen": "Check the delimiter",
  "Zeichensatz prüfen": "Check the encoding",
  "Zeichensatz wechseln": "Choose a different encoding",
  "Leere Texttabelle": "Empty text table",
  "Steuerzeichen in Texttabelle": "Control characters in the text table",
  "Zeichen passen nicht zum gewählten Zeichensatz. Als UTF-8 neu importieren.":
    "The characters do not match the selected encoding. Import again as UTF-8.",
  "Aktive PDF-Inhalte gesperrt": "Active PDF content blocked",
  "Aktive oder eingebettete Inhalte gesperrt":
    "Active or embedded content blocked",
  "Externer Datenabruf im Dokument gesperrt":
    "External data access in the document is blocked",
  "Keine inhaltliche Änderung erkannt": "No content changes detected",
  "Änderung konnte nicht sicher angewendet werden":
    "The change could not be applied safely",
  "Modell lieferte keinen gültigen Änderungsvorschlag":
    "The model did not return a valid proposed change",
  "KI-Vorschlag außerhalb der Auswahl oder ungültig":
    "AI proposal invalid or outside the selection",
  "Version nicht verfügbar": "Version unavailable",
  "Version hat sich geändert": "Version changed",
  "Die Basisversion hat sich geändert": "The base version has changed",
  Versionskonflikt: "Version conflict",
  "Versionskonflikt · Datei neu öffnen": "Version conflict · reopen the file",
  "Versionskonflikt · aktuellen Stand zuerst laden":
    "Version conflict · load the latest version first",
  "Versionskonflikt · neu laden oder separate Kopie anlegen":
    "Version conflict · reload or save a separate copy",
  "Veraltete Version · neu öffnen": "Outdated version · reopen it",
  "Temporäre Datei zuerst übernehmen": "Keep the temporary file first",
  "Temporäre Datei zuerst speichern": "Save the temporary file first",
  "Temporären Chat zuerst übernehmen": "Keep the temporary chat first",
  "Gedächtnis ist ausgeschaltet": "Memory is turned off",
  "Geheimnisse und Kontaktdaten werden nicht gespeichert":
    "Secrets and contact details are not saved",
  "Diese Erinnerung wurde bereits geändert": "This memory has already changed",
  "Erinnerung nicht mehr verfügbar": "Memory no longer available",
  "Sprachmodell nicht freigegeben": "Voice model not approved",
  "Modell nicht freigegeben": "Model not approved",
  "Medienauftrag beendet": "Media job ended",
  "Medienauftrag fehlgeschlagen": "Media job failed",
  "Medienauftrag unterbrochen": "Media job interrupted",
  "Medienauftrag nicht verfügbar": "Media job unavailable",
  "Zeitlimit für die Erzeugung erreicht": "Generation timed out",
  "Anbieter hat den Auftrag beendet": "The provider ended the job",
  "Anbieter liefert weder Mediendaten noch einen bekannten Auftragsstatus":
    "The provider returned neither media nor a recognized job status",
  "Anbieterantwort mit Zugangsdaten blockiert":
    "Provider response blocked because it contains credentials",
  "Direkte Mediendaten erforderlich. Anbieterlinks bleiben gesperrt.":
    "Direct media data required. Provider links remain blocked.",
  "Medienausgabe muss zwischen 1 Byte und 32 MiB liegen":
    "Media output must be between 1 byte and 32 MiB",
  "Dateistand geändert · Galerie aktualisieren":
    "File changed · refresh the gallery",
  "Medium nicht verfügbar": "Media unavailable",
  "Ungültige Medienantwort": "Invalid media response",
  "Ungültige Mediendaten": "Invalid media data",
  "Mediendaten beschädigt": "Corrupt media data",
  "Mediendaten fehlen": "Media data missing",
  "Ausgabe länger als freigegeben": "Output exceeds the approved duration",
  "Ausgabeformat weicht vom Auftrag ab":
    "Output format differs from the request",
  "Bild nicht lesbar": "Unreadable image",
  "Bildgröße und Format prüfen": "Check the image size and format",
  "Audioformat oder Laufzeit prüfen": "Check the audio format and duration",
  "Videoformat oder Laufzeit prüfen": "Check the video format and duration",
  "Datenziel, Kosten oder Referenz geändert":
    "Destination, cost or reference changed",
  "Referenzbild geändert · Auswahl aktualisieren":
    "Reference image changed · refresh your selection",
  "Referenzbild nicht lesbar": "Unreadable reference image",
  "Maske außerhalb des Bildes": "Mask outside the image",
  "Maske erfordert ein Referenzbild": "A mask requires a reference image",
  "Kein auswertbarer Text erkannt · bestehende Zeitmarken bleiben erhalten":
    "No usable text detected · existing timestamps are unchanged",
  "Zeitmarken prüfen": "Check the timestamps",
  "Höchstens 100 Zeitmarken": "Up to 100 timestamps",
  "Tonspur länger als 10 Minuten": "Audio track longer than 10 minutes",
  "Dateiversion geändert": "File version changed",
  "Freigabe fehlt oder ist abgelaufen": "Approval missing or expired",
  "Medienverarbeitung belegt · später erneut versuchen":
    "Media processing busy · try again later",
  "Sprachziel geändert · erneut starten":
    "Voice destination changed · restart the session",
  "Keine Sprache erkannt · bisheriger Text bleibt erhalten":
    "No speech detected · your existing text is unchanged",
  "Kein Transkript empfangen": "No transcript received",
  "Ungültige Audioantwort": "Invalid audio response",
  "Aufnahme unvollständig": "Incomplete recording",
  "Aufnahmedaten prüfen": "Check the recording data",
  "Aufnahmegröße prüfen": "Check the recording size",
  "Audiodatei prüfen": "Check the audio file",
  "Stimmauswahl prüfen": "Check the voice selection",
  "Transkript überschreitet die Längengrenze":
    "Transcript exceeds the length limit",
  "Datum oder Zeitzone prüfen": "Check the date or time zone",
  "Lokale Start- und Endzeit prüfen": "Check the local start and end times",
  "Keine zukünftige Ausführung · Uhrzeit prüfen":
    "No upcoming run · check the time",
  "Gültigen Beginn wählen": "Choose a valid start",
  "Neuen Termin festlegen": "Choose a new time",
  "Termin prüfen": "Check the scheduled time",
  "Wochentage oder Ausnahmen prüfen": "Check weekdays or exceptions",
  "Ausnahmen als JJJJ-MM-TT angeben": "Enter exceptions as YYYY-MM-DD",
  "Dieser Termin liegt nach dem Ende":
    "The scheduled time is after the end date",
  "Der Zieltag ist als Ausnahme gesperrt": "The selected day is excluded",
  "Ende liegt in der Vergangenheit": "The end date is in the past",
  "Aufgabe nicht verfügbar oder geändert": "Task unavailable or changed",
  "Aufgabe zwischenzeitlich geändert": "The task has changed",
  "Aufgabe fehlt oder wurde geändert": "Task missing or changed",
  "Vorschau abgelaufen": "Preview expired",
  "Diese Vorschau wurde bereits gespeichert":
    "This preview has already been saved",
  "Bezugsdatei nicht verfügbar": "Referenced file unavailable",
  "Termin, Ziel oder Quelle geändert · neue Vorschau erforderlich":
    "Schedule, destination or source changed · preview again",
  "Für eine Änderungsprüfung eine Datei wählen":
    "Select a file to check for changes",
  "Nur aus einem privaten, dauerhaften Gespräch":
    "Requires a private, persistent chat",
  "Zustellziel prüfen": "Check the delivery destination",
  "Externe Testzustellung bestätigen": "Confirm external test delivery",
  "Hinweis nicht verfügbar": "Notification unavailable",
  "Hinweis nicht mehr verfügbar. Liste neu öffnen.":
    "Notification no longer available. Reopen the list.",
};

const fields: Record<string, string> = {
  "Eingabe prüfen": "Check the input",
  "Auswahl prüfen": "Check the selection",
  "Wert prüfen": "Check the value",
  "Text prüfen": "Check the text",
  "Schalter prüfen": "Check the switch",
  "Funktionsrecht fehlt": "Missing permission",
  "Dienst nicht eingerichtet": "Service not configured",
  "Parameter nicht vom Modell unterstützt": "Unsupported model parameter",
};
const limits: Record<string, string> = {
  "Datei zu groß": "File too large",
  "Speicherlimit erreicht": "Storage limit reached",
  "Kontingent für Ausgabetokens ausgeschöpft": "Output token quota reached",
  "Kosten unbekannt, hartes Limit aktiv": "Cost unknown, hard limit enabled",
  "Kostenlimit für Eingabe und Antwort ausgeschöpft":
    "Cost limit for the input and response reached",
};
const networkErrors = new Set([
  "Failed to fetch",
  "Load failed",
  "NetworkError when attempting to fetch resource.",
]);
const german = new Map(Object.entries(english).map(([de, en]) => [en, de]));
const lookup = (entries: Record<string, string>, key: string) =>
  Object.hasOwn(entries, key) ? entries[key] : undefined;

function diagnostic(text: string) {
  const fixed = lookup(english, text);
  if (fixed) return fixed;
  const separator = " · ";
  const at = text.indexOf(separator);
  if (at > 0) {
    const field = lookup(fields, text.slice(0, at));
    if (field) return field + text.slice(at);
    const last = text.lastIndexOf(separator);
    const name = text.slice(0, last),
      reason = text.slice(last + separator.length);
    const limit =
      lookup(limits, reason) ??
      (/^Kontingent \w+ \([0-9.e+-]+ \+ [0-9.e+-]+ > [0-9.e+-]+\)$/.test(reason)
        ? reason.replace("Kontingent", "Quota")
        : undefined);
    if (limit) return (name === "Konto" ? "Account" : name) + separator + limit;
  }
  return text
    .replace(
      /^(\d{4}-\d\d-\d\d \d\d:\d\d) · Zeit existiert nicht · für Sommerzeit Überspringen oder Verschieben wählen$/,
      "$1 · This time does not exist due to daylight saving time. Choose Skip or Shift.",
    )
    .replace(
      /^(\d{4}-\d\d-\d\d \d\d:\d\d) · Zeit ist doppeldeutig · erste oder zweite Uhrzeit wählen$/,
      "$1 · This time occurs twice. Choose the first or second occurrence.",
    )
    .replace(
      /^Eingabe zu lang · (\d+) benötigt, höchstens (\d+) erlaubt\. Auswahl verkleinern oder Modell wechseln\.$/,
      "Input too long · $1 tokens required, limit $2. Reduce the selection or switch models.",
    )
    .replace(
      /^Ausgabegrenze des Modells überschritten · (\d+) angefordert, höchstens (\d+) möglich\. Ausgabelimit leeren oder verkleinern\.$/,
      "Output limit exceeded · $1 requested, limit $2. Clear or reduce the output limit.",
    )
    .replace(
      /^Kontext zu klein · Eingabe ≤ (\d+), verfügbar (\d+), für die Ausgabe bleiben (\d+) Tokens\. Auswahl verkleinern oder Modell wechseln\.$/,
      "Context too small · input ≤ $1, available $2, $3 tokens left for output. Reduce the selection or switch models.",
    );
}

export function displayError(message: string, language: string) {
  const en = language === "en";
  if (networkErrors.has(message))
    return en
      ? "Connection failed. Check your network and try again."
      : "Verbindung fehlgeschlagen. Netzwerk prüfen und erneut versuchen.";
  // The HTTP status and support ID identify the failing request. Never translate them.
  const support = message.match(/ · [0-9a-f]{12}$/)?.[0] ?? "";
  const code = message.match(/^HTTP \d{3} · /)?.[0] ?? "";
  const text = message.slice(code.length, message.length - support.length);
  return code + (en ? diagnostic(text) : (german.get(text) ?? text)) + support;
}

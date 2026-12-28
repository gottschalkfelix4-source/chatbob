# Zentrale Anmeldung über OpenID Connect

Chatbob unterstützt einen optionalen OpenID-Connect-Anbieter pro Installation. Ein lokales Konto und ein funktionierender lokaler Anmeldeweg bleiben erhalten. Es gibt keine automatische Kontoerstellung oder Zusammenführung anhand einer E-Mail-Adresse. Eine Verknüpfung setzt die lokale Anmeldung und den Identitätsnachweis beim Anbieter voraus. Rollen, Gruppen und Freigaben werden ausschließlich in Chatbob verwaltet.

## Einrichtung durch die Verwaltung

1. HTTPS gemäß [Betriebsanleitung](OPERATIONS.md) einrichten. `CHATBOB_ORIGIN` enthält die öffentliche HTTPS-Adresse einschließlich eines abweichenden Ports, `CHATBOB_PREFIX` den optionalen Pfad und `CHATBOB_HTTPS=1` aktiviert sichere Sitzungscookies. Anwendung und Identitätsanbieter auf getrennten Hostnamen betreiben. Ein Unterschied nur im Port isoliert keine Cookies. Für die App einen eigenen Hostnamen statt einer gemeinsamen Domain mit fremden Webanwendungen verwenden.
2. Unter **Verwaltung → SSO** die angezeigte Rückrufadresse kopieren. Beim Anbieter für genau diesen Client registrieren, einschließlich Großschreibung und Präfix. Bei `https://chat.example.test` und `/chatbob` lautet sie `https://chat.example.test/chatbob/oidc/callback`. Als Antwortmodus die Rückgabe des Autorisierungscodes in der URL-Abfrage verwenden. Den Proxy ohne Umschreiben dieses Pfades einrichten. Zugriffprotokolle für Anmeldeparameter unterbinden.
3. Der Anbieter muss [OpenID Connect Discovery](https://openid.net/specs/openid-connect-discovery-1_0.html), den Authorization Code Flow mit [PKCE S256](https://www.rfc-editor.org/rfc/rfc7636.html), die Scopes `openid email` und signierte ID-Tokens per RS256 oder ES256 unterstützen. Benötigt werden `iss`, `sub`, `aud`, `exp`, `iat`, `nonce`, `email` und ein boolesches `email_verified=true`. Öffentliche Signaturschlüssel brauchen ein eindeutiges `kid`. Diese Implementierung verwendet keine zusätzliche UserInfo-Abfrage. Geheimnisbasierte Clients benötigen `client_secret_basic`, öffentliche Clients die Methode `none`.
4. Den exakten HTTPS-Issuer und die Client-ID eintragen. Das gemeinsame Geheimnis nur für einen vertraulichen Client eingeben. Es wird getrennt im verschlüsselten Tresor gespeichert und beim Aktualisieren erneut abgefragt. Für interne Ziele zusätzlich interne Verbindungen in den Richtlinien erlauben und den internen Anbieter markieren. Auch hier muss TLS mit einer für den App-Server gültigen Zertifikatskette funktionieren.
5. **Adresse prüfen** löst das Ziel auf. Die angezeigten Adressen prüfen, den Abruf von Metadaten und öffentlichen Schlüsseln freigeben und **Prüfen und aktivieren** wählen. Änderungen erfordern eine kürzlich bestätigte Administratorsitzung. Ein Fehlschlag lässt die vorhandene Konfiguration bestehen.
6. Zunächst mit einem normalen Testkonto anmelden und die Verknüpfung ausprobieren. Mindestens einen lokalen Administrationszugang mit zweitem Faktor und sicheren Wiederherstellungscodes erhalten. Beim Wechsel des Issuers oder der Client-ID zuerst SSO abschalten. Dadurch werden die Verknüpfungen, das hinterlegte Client-Geheimnis, offene Anmeldevorgänge und die zentralen Browsersitzungen entfernt.

Die App akzeptiert nur einen kanonischen HTTPS-Issuer mit Endpunkten am selben Host und Port. Abfragen, Umleitungen und aus dem ID-Token gelieferte Schlüsseladressen sind ausgeschlossen. Externe Dienste sind auf öffentliche HTTPS-Ziele an Port 443 oder 8443 begrenzt. Interne Adressen werden separat bestätigt. Die App prüft die aufgelösten Ziele vor jeder Anfrage. Bei einem internen Adresswechsel erneut prüfen und speichern. Der Browser muss den Autorisierungsendpunkt erreichen, der Server zusätzlich Discovery-, Token- und JWKS-Endpunkt.

## Verwendung

- Mit dem lokalen Konto anmelden und **Einstellungen → Sicherheit → Zentrale Anmeldung** öffnen.
- Lokales Passwort und bei aktivierter Zwei-Faktor-Anmeldung einen gültigen zweiten Faktor eingeben. **Zum Anbieter** wählen, dort anmelden und die in Chatbob angezeigte Identität ausdrücklich bestätigen. Die beim Anbieter verifizierte E-Mail-Adresse muss mit dem lokalen Konto übereinstimmen. Andere Sitzungen und persönliche API-Schlüssel werden beim Verknüpfen und beim Trennen widerrufen.
- Für spätere Anmeldungen **Zentral anmelden** wählen. Das lokale zweite Merkmal bleibt wirksam. Die lokale Anmeldung per Passwort bleibt verfügbar.
- Zum Trennen erneut in den Sicherheitseinstellungen die lokalen Anmeldedaten bestätigen. Verknüpfte Konten können erst nach dem Trennen über den lokalen Administrationsweg einen Passwort-Wiederherstellungscode erhalten.
- Eine Abmeldung beendet die Chatbob-Sitzung. Die Sitzung beim Identitätsanbieter ist eigenständig. Bei gemeinsam genutzten Geräten auch dort abmelden. Bei gesperrten Nutzern die Sitzungen in der Chatbob-Verwaltung beenden oder das Konto dort sperren. Änderungen am externen Verzeichnis werden nicht laufend synchronisiert.

## Daten, Grenzen und Prüfung

Die Zuordnung speichert eine Prüfsumme über die Kombination von Issuer und Subject gemäß [OpenID Connect Core, Abschnitt 5.7](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability). Eine bestätigte Mailadresse ist eine zusätzliche Voraussetzung. Ein neuer Subject-Wert mit gleicher Mailadresse bekommt dadurch keinen Zugang. Änderungen der Adresse oder Identität erfordern eine erneute verifizierte Verknüpfung.

Der Browser erhält ein kurzlebiges, HttpOnly-gebundenes Cookie für die Rückkehr vom Anbieter. Die normale Chatbob-Sitzung bleibt auf `SameSite=Strict`. PKCE-Verifier und Bindungsdaten liegen als verschlüsselte Einmaltickets höchstens fünf Minuten vor. Erst nach gültiger Signatur-, Aussteller-, Adressaten-, Zeit-, Nonce- und Identitätsprüfung kann der Browser innerhalb von höchstens 90 Sekunden den Vorgang auf der eigenen Seite bestätigen. Die Rückkehr vom Anbieter allein legt keine Sitzung an. Zugriffstokens, ID-Tokens und Refresh-Tokens werden nicht dauerhaft gespeichert. Die Prüfung verwendet [PyJWT mit vorgegebenen Algorithmen](https://pyjwt.readthedocs.io/en/stable/api.html) und orientiert sich am [OAuth-Sicherheitsstandard RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html).

Die Verbindung zum Anbieter sieht Client-ID, Rückrufadresse und die für die Anmeldung nötigen Protokolldaten. Chatverläufe, Dokumente, Anbieter-API-Schlüssel und lokale Passwörter werden in diesem Ablauf nicht übertragen. Der IdP kann eigene Protokolle führen. Chatbob speichert Ereignisse wie Verknüpfung und Anmeldung ohne Autorisierungscode oder Token. Bei veralteten Links, fehlenden Bestätigungen, gewechselter Konfiguration oder verweigertem Zugriff lokal anmelden und die Verknüpfung kontrollieren.

```sh
uv run --frozen pytest -q tests/test_oidc.py
npm run build
uv run --frozen python -m tests.oidc_browser
```

Die Tests verwenden ausschließlich einen lokalen TLS-Testanbieter, temporäre Daten, zur Laufzeit erzeugte Schlüssel und einmalige Zertifikate ohne Installation im System. Die API-Probe prüft öffentliche und vertrauliche Clients, Passwortnachweis, MFA, abgelehnte Signaturen und Claims, falschen Issuer, alte Tickets, Umleitungen, geänderte DNS-Ziele und Entzug der Netzfreigabe. Die Browserprobe setzt installiertes Playwright-Chromium voraus. Sie durchläuft Einrichtung, Kontoverknüpfung auf getrennten Hosts, Abmeldung und erneute Anmeldung unter `/chatbob/`. Zusätzlich prüft sie den optionalen Einladungscode und die Entfernung alter Chatbob-Tabdaten. Ein produktiver Identitätsanbieter und Verzeichnissynchronisation wurden damit nicht getestet.

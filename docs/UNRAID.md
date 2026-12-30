# Chatbob auf Unraid

## Update auf 0.9.1

**Bei einer vorhandenen Installation** bleiben Datenpfad, Benutzer, Schlüssel, URLs und das Office-Volume erhalten. Der Installer weiter unten richtet eine neue Instanz ein.

1. Änderungen speichern, Aufträge beenden und die bisherigen DockerMan-Vorlagen mit ihren Image-Tags sichern. Web und Office stoppen. Eine [getrennte Sicherung mit Tresorschlüssel](OPERATIONS.md) anlegen und die Wiederherstellung prüfen.
2. Unter **Docker → Bearbeiten → Repository** die beiden vorhandenen Container einzeln aktualisieren. Zuerst Office anwenden, dann die Web-App. Bei einem eigenen AppData-Pfad oder Port die vorhandenen Werte beibehalten.

   | Container | Repository für Linux amd64 |
   |---|---|
   | `chatbob-office` | `ghcr.io/gottschalkfelix4-source/chatbob-office:0.9.1` |
   | `chatbob` | `ghcr.io/gottschalkfelix4-source/chatbob:0.9.1` |
   | `chatbob-browser`, optional | `ghcr.io/gottschalkfelix4-source/chatbob:browser-0.9.1` |

3. Die Oberfläche neu laden. Unter `/api/boot` am bisherigen Chatbob-Ursprung einschließlich eines eventuellen Pfadpräfixes die Version `0.9.1` und `office: true` prüfen. Wenn statt der Anmeldung die Ersteinrichtung erscheint, Web stoppen und Datenpfad sowie `CHATBOB_DATA` prüfen. Keine zweite Instanz im leeren Pfad einrichten.
4. Eine bekannte Datei und den Verlauf öffnen. Erst dann laufende Aufgaben und Zustellungen wieder freigeben. Beim Update von 0.8.1 oder 0.9.0 auf 0.9.1 bleibt das Datenbankschema bei Version 3.

**Wenn der Browser bereits eingerichtet ist**, beende vor dem Update die Sitzungen. Aktualisiere auch das Repository von `chatbob-browser` auf den oben genannten Tag. Behalte das bestehende Seccomp-Profil aus 0.9.0 und den Socket bei. Das Profil ist unverändert. Das Vorbereitungsskript für die Erstinstallation überschreibt keine bestehenden Vorlagen.

## Interaktiven Browser einrichten

Ab 0.9.1 erkennt der Starttest auch das abgeschaltete virtuelle IPIP-Gerät `tunl0`, das einige Unraid-Kernel in netzlosen Containern anlegen. Die Prüfung kontrolliert Typ, Verknüpfung, Status und Routen. Eine vorhandene Datei `bonding_masters` muss leer sein. Bei zusätzlichen Netzwerkkarten bricht die Prüfung ab. Die [Netzwerkeinstellung `none`](https://docs.docker.com/engine/network/drivers/none/) und die Chromium-Sandbox bleiben erforderlich.

Der [Browser](BROWSER.md) ist optional. Er benötigt einen isolierten dritten Container mit bis zu 2 GiB RAM. Der Lesemodus funktioniert mit Web und Office allein. Verwende einen vertrauenswürdigen Chatbob-Server, eine öffentliche HTTPS-Zieldomain und einen geschützten Zugang zu Chatbob. Eine LAN-Adresse über unverschlüsseltes HTTP reicht für eine Anmeldung im Arbeitsbereich nicht aus.

1. Im lokalen Unraid-Terminal das [Vorbereitungsskript](../deploy/unraid/prepare-browser.sh) für diese Version prüfen und ausführen. Das Skript lädt das Browser-Image, prüft die SHA-256-Werte von Vorlage und Seccomp-Profil und startet einen temporären Chromium-Test ohne Netzwerk. Vorhandene abweichende Dateien bleiben erhalten. Laufende Chatbob-Container werden nicht angefasst.

   ```bash
   browser_script=$(curl -qfsSL --proto '=https' --proto-redir '=https' https://github.com/gottschalkfelix4-source/chatbob/releases/download/v0.9.1/prepare-browser.sh) && bash -c "$browser_script"
   ```

2. Nach `Sandboxed Chromium is ready.` im Docker-Tab **Container hinzufügen** und die Vorlage **chatbob-browser** auswählen. Netzwerk `none`, kein Port, kein AppData-Mount und keine zusätzlichen Rechte. Die Vorlage bindet nur `chatbob-browser-socket:/browser-bridge:rw` ein. Anwenden und auf `healthy` warten. Das Image liegt beim Paket `chatbob` unter dem Tag `browser-0.9.1`.
3. Bei **chatbob** in der erweiterten Ansicht die **zusätzlichen Parameter** um das folgende Argument ergänzen. Das vorhandene Office-Volume stehen lassen. Bei einer bestehenden gleichnamigen Zuordnung zuerst deren Herkunft prüfen.

   ```text
   --volume=chatbob-browser-socket:/browser-bridge:ro
   ```

4. Für den Zugang über einen TLS-Proxy `CHATBOB_HTTPS=1` und `CHATBOB_ORIGIN=https://chat.example.org` mit dem tatsächlichen Ursprung, gegebenenfalls samt Port, setzen. `CHATBOB_PREFIX` bleibt getrennt. Den HTTP-Port der App nur vom vertrauenswürdigen Proxy erreichbar machen. Alternativ bei der lokalen Standardbindung einen SSH-Tunnel und `http://127.0.0.1:8177` mit dazu passendem Ursprung verwenden. [Proxy und Zugriff](OPERATIONS.md)
5. Web-Einstellungen anwenden. Mit einem Verwaltungskonto unter **Entdecken → Browser → Erlaubte Ziele verwalten** den exakten Host eintragen, **Interaktive Anmeldung erlauben** für diesen Host markieren und speichern. Die Gruppenrechte für Web und Recherche müssen vorliegen. Unter **Interaktiv** zuerst eine vertraute Testseite öffnen. Testprofil beenden und noch einmal öffnen. Die frühere Anmeldung darf nicht übernommen werden.

**Bei Problemen** prüfe `docker logs --tail 30 chatbob-browser` und die Healthchecks. Liegt der Browserdienst auf einem anderen Docker-Host oder fehlt die gemeinsame Socket-Zuordnung, bleibt er getrennt. Für die Sandbox braucht der Host unprivilegierte User-Namespaces sowie das mitgelieferte Seccomp-Profil. Falls der Test scheitert, den Browser ausgeschaltet lassen. Vermeide `--privileged`, `--no-sandbox` und eine Aufhebung des Seccomp-Schutzes. [Chromium im Container](https://playwright.dev/docs/docker) · [Docker-Seccomp](https://docs.docker.com/engine/security/seccomp/) · [Unraid-Dockerverwaltung](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/)

**Ohne Registry-Zugriff** die benötigten Archive, `SHA256SUMS`, `prepare-browser.sh`, `chatbob-browser.xml` und `browser-seccomp.json` aus dem [Release](https://github.com/gottschalkfelix4-source/chatbob/releases/tag/v0.9.1) in ein leeres Verzeichnis laden. Dort die Prüfsummen vergleichen. Mit allen sechs Dateien aus der Prüfliste kann man `sha256sum -c SHA256SUMS` verwenden. Dann die benötigten Archive über `docker load -i chatbob-browser-amd64.tar.gz` und entsprechend für Web und Office einlesen. `bash ./prepare-browser.sh --offline` prüft die lokalen Dateien und das eingeladene Browser-Image. Weiter mit Schritt 2.

**Browser wieder abschalten** unter **Erlaubte Ziele verwalten** die interaktiven Freigaben entfernen, speichern, den Browser-Container stoppen und dessen automatischen Start ausschalten. Bei Web nur das zusätzliche Browser-Volume entfernen. Für die vollständige Rückkehr auf die frühere Version den [Rückweg](#installation-und-aktualisierung-verstehen) beachten.

## Erstinstallation mit einer Zeile

Im lokalen Unraid-Terminal als `root` ausführen. Die Zeile lädt die [Version 0.9.1 des Installers](https://raw.githubusercontent.com/gottschalkfelix4-source/chatbob/v0.9.1/deploy/unraid/install.sh) und startet sie erst nach erfolgreichem Download. Wer das Skript vorher prüfen möchte, findet es [hier im Projekt](../deploy/unraid/install.sh). Der Befehl setzt einen veröffentlichten Tag und die unten beschriebenen Images oder Release-Dateien voraus.

```bash
chatbob_script=$(curl -qfsSL --proto '=https' --proto-redir '=https' https://raw.githubusercontent.com/gottschalkfelix4-source/chatbob/v0.9.1/deploy/unraid/install.sh) && bash -c "$chatbob_script"
```

1. **Voraussetzungen prüfen.** Linux auf x86-64, gestartetes Array, lokaler Docker-Dienst, privates Appdata-Verzeichnis und freier TCP-Port 8177. Auf dem Datenträger müssen Images, Nutzdaten und Sicherungen Platz finden. Die Verzeichnisse `/mnt/user/appdata` und `/boot/config/plugins/dockerMan` müssen vorhanden sein. Für die Ersteinrichtung darf `/mnt/user/appdata/chatbob` noch nicht existieren.
2. **Adresse wählen.** Eingabe bestätigt `127.0.0.1`. Damit ist der Webdienst vom Server aus erreichbar. Eine erkannte private IPv4-Adresse steht zur Auswahl für ein vertrauenswürdiges LAN. Eine andere private IPv4 des Servers kann direkt eingetragen werden. Die Bindung gilt für alle Geräte, die diese Adresse erreichen können. Ohne interaktives Terminal gilt Loopback.
3. **Start prüfen.** Der Installer wartet auf einen erfolgreichen Office-Socket-Test und die Antwort der Web-App. Im Docker-Bereich erscheinen `chatbob-office` und `chatbob` als getrennte Container. Die Seite gegebenenfalls neu laden. Bei Bedarf Autostart für beide in DockerMan aktivieren und Office vor Chatbob einordnen.
4. **Einrichtungscode lesen.** Den Code auf Wunsch direkt am Ende im interaktiven Terminal anzeigen lassen. Bei einer umgeleiteten Ausgabe gibt es nur die Anleitung. Zum späteren Abruf vor dem ersten Login lokal `docker exec -it chatbob python -m server.maintenance setup-code` ausführen. Den Code vertraulich halten, das erste Administratorkonto einrichten und einen Modellanbieter erst in der Verwaltung konfigurieren. Die Images und Vorlagen enthalten keine Zugangsdaten.

**Für die Anmeldung und Mikrofonzugriff HTTPS verwenden.** Die direkte LAN-Adresse transportiert HTTP im Klartext. Einen TLS-Proxy oder einen eigenen SSH-Tunnel verwenden, bevor Zugangsdaten übertragen werden. Keine Portweiterleitung aus dem Internet konfigurieren. Das Wort „öffentlich“ bezieht sich bei diesem Paket auf die Downloadquellen.

Bei der Standardeinstellung kann ein berechtigter SSH-Benutzer beispielsweise auf seinem Client `ssh -N -L 8177:127.0.0.1:8177 BENUTZER@SERVER` ausführen. Danach auf diesem Client `http://127.0.0.1:8177/` öffnen. Der Hostname muss zur konfigurierten Browser-Adresse passen. Ein bereits belegter lokaler Client-Port erfordert einen passenden alternativen Port und Origin.

## Installation und Aktualisierung verstehen

Ab Version 0.2.0 bleibt das Datenbankschema unverändert. Von 0.1.x aus aktualisiert die Web-App die Datenbank beim ersten Start auf Schema 3. Die integrierte Suche benötigt keinen weiteren Container und keinen eigenen Port.

Für den Rückweg alle beteiligten Container stoppen und die alten Image-Tags mit dem **getrennt gesicherten alten Datenstand** verwenden. Das alte Programm darf das neue Schema nicht öffnen. Spätere Änderungen, Löschungen und Rechteentzüge fehlen im alten Stand. Vor einer erneuten Freigabe prüfen. [Geprüfte Rückkehr und Wiederherstellung](UPGRADE-CHECKS.md).

| Element | Vorgabe |
|---|---|
| Web-App | `ghcr.io/gottschalkfelix4-source/chatbob:0.9.1`, Netzwerk `bridge`, 2 GiB RAM und 3 CPUs als Obergrenze |
| Office | `ghcr.io/gottschalkfelix4-source/chatbob-office:0.9.1`, Netzwerk `none`, kein Host-Port, 1,5 GiB RAM und 2 CPUs |
| Daten | `/mnt/user/appdata/chatbob/data` wird in der App zu `/data`. Die aktive Instanz liegt standardmäßig im Unterordner `main`. |
| Sicherungen | `/mnt/user/appdata/chatbob/backups` ist für das Wartungswerkzeug reserviert. Kein Zugriff aus der Web-App. |
| Interne Kommunikation | Docker-Volume `chatbob-office-socket`, schreibbar für Office und schreibgeschützt für die Web-App. Es enthält nur den Unix-Socket. |
| DockerMan | `/boot/config/plugins/dockerMan/templates-user/my-chatbob.xml` und `my-chatbob-office.xml` |
| Zusätzliche Dienste | Ein Modellserver, eine lokale Spracheinrichtung und der isolierte Code-Dienst sind separat einzurichten. Das Installationspaket enthält App und Office. |

Beide Container laufen als UID und GID 10001, mit schreibgeschütztem Root-Dateisystem, begrenztem temporärem Speicher und ohne zusätzliche Linux-Berechtigungen. Office erhält weder Zugriff auf das Datenverzeichnis noch auf den Docker-Socket. Die Nutzdaten und Archivverzeichnisse erhalten Modus `0700`. Appdata von öffentlichen Dateifreigaben und automatischen Verschiebungen der aktiven SQLite-Dateien ausnehmen. Für eine feste Poolzuordnung kann vor der Installation zum Beispiel `export CHATBOB_APPDATA=/mnt/cache/appdata/chatbob` gesetzt werden, falls der eigene Pool `cache` heißt. Die Anleitung nutzt im Folgenden die Standardpfade.

Die Installation unterstützt `CHATBOB_BIND` für `127.0.0.1` oder eine private IPv4-Adresse, `CHATBOB_PORT` zwischen 1024 und 65535, `CHATBOB_APPDATA` sowie `CHATBOB_TEMPLATES` für abweichende absolute Verzeichnisse. Eine gesetzte Bind-Adresse überspringt die Auswahl. Änderungen von Bindung und Port erscheinen auch in der installierten Benutzer-Vorlage. Den Dienst anschließend über **Docker → Chatbob → Bearbeiten** verwalten. Die Parameter für die Portbindung und den internen Socket stehen in der erweiterten Ansicht unter **Zusätzliche Parameter**. Eine zweite Portzuordnung könnte den Dienst an weiteren Adressen veröffentlichen.

**HTTPS-Proxy.** Die öffentliche URL in DockerMan auf etwa `https://chat.example.net` setzen, `CHATBOB_HTTPS` auf `1` und bei Bedarf `CHATBOB_PREFIX` auf `/chatbob`. Den WebUI-Link entsprechend anpassen. Ein auf dem Host laufender Proxy erreicht das Loopback-Ziel. Bei getrennten Containern eignet sich ein gemeinsames privates Docker-Netz nur für Proxy und App. Das Proxy-Ziel lautet dann `http://chatbob:8177`. Office bleibt auf `none`. URI und Host unverändert durchreichen, SSE-Pufferung deaktivieren, WebSockets für die Sprachroute unterstützen und Upload- und Zeitgrenzen beachten. Siehe [Proxy-Beispiel und Fehlersuche](OPERATIONS.md) sowie [Nginx-Konfiguration](../deploy/nginx.conf).

**Download und Herkunft.** Das Skript vergleicht beide unveränderten Vorlagen mit eingebetteten SHA-256-Prüfsummen. Es versucht, die exakt versionierten Images aus GHCR zu laden. Scheitert ein Abruf, lädt es die betreffende Datei `chatbob-amd64.tar.gz` oder `chatbob-office-amd64.tar.gz` und `SHA256SUMS` vom [GitHub-Release v0.9.1](https://github.com/gottschalkfelix4-source/chatbob/releases/tag/v0.9.1). Erst nach einem eindeutigen Prüfsummentreffer lädt [Docker das komprimierte Archiv](https://docs.docker.com/reference/cli/docker/image/load/). Danach müssen der richtige Tag und `linux/amd64` lokal vorhanden sein. Die Prüfsummen erkennen Übertragungsfehler. Wer den Release verändern kann, kann auch die zugehörigen Prüfsummen ersetzen. Für den Download sind HTTPS-Verbindungen zu GitHub, dessen Asset-Servern und GHCR erforderlich. Automatische Neuinstallationen oder Updates über `latest` werden nicht eingerichtet.

**Manuelle Vorlagen.** Die [Web-Vorlage](../deploy/unraid/chatbob.xml) und [Office-Vorlage](../deploy/unraid/chatbob-office.xml) können auch als die obigen `my-*.xml`-Dateien abgelegt werden. Dafür die Datenverzeichnisse zuvor mit den genannten Rechten anlegen, das benannte Volume erzeugen und im Docker-Bereich über **Container hinzufügen** erst Office, dann die App auswählen. Die Standardvorlagen verwenden Loopback. Vorhandene Vorlagen vorher separat sichern. Hinweise zum [Docker-Bereich von Unraid](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/overview/) und den [Verzeichnissen von DockerMan](https://github.com/unraid/webgui/blob/master/emhttp/plugins/dynamix.docker.manager/include/DockerClient.php).

## Wartung

Diese Hilfsfunktion im Terminal verwendet die Standardpfade und dieselbe App-Version. Die Funktion gibt dem kurzlebigen Wartungscontainer keinen Netzwerkzugriff. Passwörter werden im Terminal abgefragt. Für neue Sicherungen stets neue Dateinamen wählen.

```bash
chatbob_ops() {
  docker run --rm -it --init --network none --read-only --no-healthcheck \
    --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges=true \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777 \
    -v /mnt/user/appdata/chatbob/data:/data \
    -v /mnt/user/appdata/chatbob/backups:/backups \
    -e CHATBOB_DATA=/data/main -e CHATBOB_TEMP=/data \
    --entrypoint python ghcr.io/gottschalkfelix4-source/chatbob:0.9.1 \
    -m server.maintenance "$@"
}
chatbob_ops doctor
chatbob_ops backup /backups/stand-01.cba
chatbob_ops verify /backups/stand-01.cba
chatbob_ops checkpoint /backups/rechte-01.cbp
chatbob_ops verify /backups/rechte-01.cbp --policy
chatbob_ops key-backup /backups/tresor-01.cvk
chatbob_ops drill /backups/stand-01.cba --policy /backups/rechte-01.cbp --vault /backups/tresor-01.cvk
```

Für den Rechtestand dasselbe Passwort wie für die Daten verwenden. Das Tresorarchiv erhält ein eigenes Passwort und einen getrennten externen Aufbewahrungsort. Die verschlüsselten Kopien zusätzlich auslagern. Nach Widerrufen, Löschungen und Auftragsausführungen den Rechtestand erneuern. Die App für einen tatsächlichen Wechsel anhalten. Die Wiederherstellung legt immer einen neuen Slot an, zum Beispiel mit `chatbob_ops restore /backups/stand-01.cba --to /data/probe01`. Erst nach Prüfung `CHATBOB_DATA` in der Web-Vorlage auf `/data/probe01` ändern und die App erneut starten. Für den Fall eines vollständigen Plattenverlusts die [Anleitung zur Wiederherstellung](OPERATIONS.md) mit zusätzlichem Rechtestand und Tresorarchiv beachten.

**Versionswechsel.** Beide bisherigen Image-Tags und die Vorlagen sichern. Eine geprüfte Sicherung und eine Wiederherstellungsprobe anlegen. Neue Image-Versionen bewusst in den beiden Vorlagen eintragen. Bei einem Fehler die vorherigen Tags mit einem isoliert geprüften, dazu passenden Datenstand starten. Aktive Datenbanken und den Tresorschlüssel niemals einzeln durch ältere Kopien ersetzen. Bei älteren Docker-Engines die [Hinweise zur Bindung an Loopback](https://docs.docker.com/engine/network/port-publishing/) beachten und die Erreichbarkeit von einem zweiten Gerät kontrollieren.

## Bei einem abgebrochenen Start

- **Vorhandene Daten, Vorlagen oder gleichnamige Container.** Der Installer steigt vor Änderungen aus. Eine vorhandene Installation per DockerMan prüfen und weiterverwenden. Bei einem Fehler nach dem Start bleiben bereits gespeicherte Daten erhalten.
- **Port belegt oder falsche IP.** Freien Port oder eine tatsächlich am Host konfigurierte private IPv4 wählen. Der Installer entfernt bei einem Fehler nur die selbst erzeugten Container anhand ihrer IDs, sein eigenes Volume und unverändert übernommene Vorlagen. Vorhandene Nutzdaten bleiben bestehen.
- **Office nicht bereit.** In DockerMan den Zustand und das Volume `chatbob-office-socket` beider Container prüfen. Office benötigt Schreibzugriff auf `/bridge`, die App nur Lesezugriff. Keine Freigabe auf die Datenbank hinzufügen.
- **HTTP 403 bei Anmeldung.** Browseradresse einschließlich Schema und Port mit `CHATBOB_ORIGIN` vergleichen. Das Präfix steht separat. Für direkte LAN-Nutzung und sichere Cookies HTTPS einrichten.
- **Prüfsumme oder Image fehlt.** Beide Quellen derselben Version prüfen. Bei abweichenden Prüfsummen keine fremde Datei laden und keine Prüfung abschalten.

## Testumfang

`uv run --frozen pytest -q tests/test_ops_unraid.py` prüft alle drei Vorlagen, die Version und SHA-256-Bindung. `uv run --frozen python -m tests.ops_unraid` startet einen netzlosen Linux-Testcontainer mit schreibgeschützt eingebundenen Testquellen, temporären Verzeichnissen und simulierten Befehlen für Docker, curl und die Netzwerkschnittstellen. Er erhält keinen Docker-Socket. Der Test umfasst 21 Fälle für die Erstinstallation und elf für die Browser-Einrichtung, einschließlich fehlender Sandbox, Offline-Betrieb, Teilübertragungen, defekter Prüfsummen, bestehender Objekte, interaktiver IP-Auswahl und kontrolliertem Aufräumen. Das ist kein Test auf einem echten Unraid-Host. Weitere lokale Ergebnisse stehen im [Betriebsprüfbericht](OPERATIONS-TESTS.md).

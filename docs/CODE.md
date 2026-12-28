# Isolierte Codeausführung

Über **Plus → Code-Arbeitsbereich** lassen sich Quelltext und statisches HTML prüfen. Für Python und JavaScript gibt es einen optionalen Dienst. Die HTML-Ansicht verwendet eine Inhaltsliste, eine restriktive Content Security Policy und ein isoliertes iframe. Eingebettete Skripte und externe Ressourcen bleiben abgeschaltet.

## Aktivieren

```sh
docker compose --profile code up -d --build --wait
```

Die Verwaltung muss Codeausführung zusätzlich erlauben und das Konto benötigt das Funktionsrecht `code`. Sichtprüfung und Bestätigung vor jedem Auftrag sind erforderlich. Das Öffnen einer Datei und Modellantworten starten keinen Prozess. Die Unraid-Grundinstallation enthält den optionalen Dienst nicht.

Der [Build](../deploy/code_build.py) prüft die fest hinterlegten Hashwerte der Laufzeitdateien. Er verwendet [Wasmtime](https://github.com/bytecodealliance/wasmtime/releases/tag/v52.0.1), einen [inoffiziellen CPython-WASI-Build](https://github.com/brettcannon/cpython-wasi-build) und [QuickJS-ng](https://github.com/quickjs-ng/quickjs/releases/tag/v0.19.0). Hinweise zum [Sicherheitsmodell von Wasmtime](https://docs.wasmtime.dev/security.html) sind bei Updates wichtig.

## Eingrenzung

Der [Worker](../deploy/code_worker.py) erhält Programm und ausgewählte Texte über einen Unix-Socket. Sein Container hat kein Netzwerk, kein Datenbankvolume und kein Docker-Socket. Es gibt keinen freien Host-Dateizugriff. Gastprogramme erhalten die ausdrücklich ausgewählten Inhalte aus demselben Projekt als `files`. Für Python ist die Standardbibliothek schreibgeschützt verfügbar.

Pro Auftrag gelten 65.536 Zeichen Quelltext, bis zu fünf aktuelle Textdateien mit jeweils höchstens 256 KiB und 1 MiB für die gesamte serialisierte Eingabe. Zusätzlich gelten Speicher-, Ausgabe-, Zeit- und Rechenlimits. Es gibt keine Paketinstallation. Prüfe fremden Code auch bei aktiver Isolation. Kritische Daten sollten nicht in nicht vertrauenswürdige Programme eingegeben werden.

## Gegenprobe

```sh
docker build -f deploy/code.Dockerfile -t chatbob-code:dev .
uv run python -m tests.code_isolation
```

Der Test verwendet Wegwerfcontainer. [Die Browserprobe](../tests/code_ui.mjs) ist für eine gesonderte neue Installation auf Port 18657 mit synthetischen Konten vorgesehen. Sie darf nur gegen einen leeren Testarbeitsbereich laufen.

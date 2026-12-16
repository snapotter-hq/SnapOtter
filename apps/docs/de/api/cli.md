---
description: "Kommandozeilen-Client für einen selbst gehosteten SnapOtter-Server. Installation, Konfiguration, Befehle, JSON-Modus und Exit-Codes."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 1c14a7f70fd0
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Kommandozeilen-Client für einen selbst gehosteten SnapOtter-Server. Er lädt eine Datei zu einem Tool hoch, verfolgt den Job (synchron `200` oder in der Warteschlange `202`) und speichert das Ergebnis, sodass Skripte und CI-Jobs keine Multipart-Anfragen mit curl zusammenbauen müssen.

Die CLI ist ein schlanker Client für die öffentliche API. Sie enthält keine Bild-, Medien- oder Dokument-Engines.

## Installation {#install}

Das Paket ist nicht auf npm veröffentlicht. Führen Sie es aus einem Checkout aus oder verlinken Sie es nach dem Build.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Erfordert Node 22.22 oder neuer.

## Konfiguration {#configure}

Erstellen Sie in SnapOtter unter Settings > API Keys einen API-Schlüssel. Ein Sitzungs-Token von `POST /api/auth/login` funktioniert ebenfalls.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Die Datei wird mit den Berechtigungen `0600` nach `~/.config/snapotter/config.json` geschrieben. Unter Windows folgt sie `XDG_CONFIG_HOME` oder `%USERPROFILE%\.config`. Den Speicherort überschreiben Sie mit `--config` oder `SNAPOTTER_CONFIG`.

Flags haben Vorrang vor Umgebungsvariablen, und Umgebungsvariablen haben Vorrang vor der Datei:

| Einstellung | Flag | Umgebungsvariable |
|---|---|---|
| Server-URL | `--url` | `SNAPOTTER_URL` |
| API-Schlüssel | `--api-key` | `SNAPOTTER_API_KEY` |

CI-Läufe können die Konfigurationsdatei ganz weglassen:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Verwendung {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Eine Tool-ID kann auch selbst der Befehl sein, `snapotter resize photo.jpg` ist also dasselbe wie `snapotter run resize photo.jpg`.

Einstellungen sind ein einzelnes JSON-Objekt, inline oder als `@file`. `snapotter tools` listet die IDs auf, die dieser Build kennt. Ist die CLI älter als der Server, übergeben Sie mit `--path image/new-tool` einen rohen Pfad.

Ohne `-o` landet das Ergebnis im aktuellen Verzeichnis unter dem Dateinamen, den der Server gewählt hat. Eine vorhandene Datei wird nur überschrieben, wenn `--force` übergeben wird.

Der Fortschritt geht nach stderr. Bei Erfolg enthält stdout nur den absoluten Pfad der gespeicherten Datei, daher funktioniert `out=$(snapotter resize photo.jpg -s '{"width":100}')`.

### Pipelines {#pipelines}

Der Pipeline-Endpunkt der API nimmt denselben Upload entgegen, daher kann `run` ihn ansteuern:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Jobs in der Warteschlange {#queued-jobs}

Lange laufende Tools und jedes Tool, dessen synchrones Zeitfenster abläuft, antworten mit `202`. Die CLI fragt `GET /api/v1/jobs/:jobId` ab, bis der Job abgeschlossen ist. Mit `--timeout` begrenzen Sie diese Wartezeit (Standard 300 Sekunden) und mit `--request-timeout` jede HTTP-Anfrage (Standard 120 Sekunden).

Läuft eine Wartezeit ab, kann der Job noch laufen. Der Fehler enthält die ID:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON-Modus {#json-mode}

`--json` gibt ein einzelnes Objekt auf stdout aus und unterdrückt den Fortschritt. Auch Fehler kommen als JSON zurück, mit dem Exit-Code darin.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Form bei Erfolg:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Form bei Fehler:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Exit-Codes {#exit-codes}

| Code | Bedeutung |
|---|---|
| 0 | Erfolg |
| 1 | Unerwarteter Fehler |
| 2 | Aufruffehler (ungültiges Flag, fehlende Datei, unbekanntes Tool) |
| 3 | Konfigurationsfehler (keine URL oder kein API-Schlüssel) |
| 4 | Authentifizierung fehlgeschlagen |
| 5 | Server- oder Netzwerkfehler |
| 6 | Der Job ist fehlgeschlagen oder wurde abgebrochen |
| 7 | Zeitüberschreitung beim Verfolgen des Jobs |

## Einschränkungen {#limits}

- Eine Datei pro Aufruf, sofern das Tool nicht mehrere akzeptiert; übergeben Sie alle Dateien nach der Tool-ID, dann sendet die CLI sie als separate `file`-Teile.
- Batch (`/batch`) und Operationen der Dateibibliothek werden noch nicht unterstützt.
- Die gesamte Datei wird vor dem Upload in den Speicher gelesen, daher sollten sehr große Videos vorerst mit `curl` gesendet werden.

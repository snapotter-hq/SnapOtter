---
description: "Opdrachtregelclient voor een zelfgehoste SnapOtter-server. Installatie, configuratie, opdrachten, JSON-modus en exitcodes."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 12fabec909b6
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Opdrachtregelclient voor een zelfgehoste SnapOtter-server. Hij uploadt een bestand naar een tool, volgt de job (synchroon `200` of in de wachtrij `202`) en slaat het resultaat op, zodat scripts en CI-jobs geen multipart-verzoeken met curl hoeven samen te stellen.

De CLI is een lichte client bovenop de publieke API. Hij bevat geen engines voor afbeeldingen, media of documenten.

## Installatie {#install}

Het pakket is niet gepubliceerd op npm. Voer het uit vanuit een checkout, of link het na het bouwen.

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

Vereist Node 22.22 of nieuwer.

## Configuratie {#configure}

Maak in SnapOtter een API-sleutel aan onder Settings > API Keys. Een sessietoken van `POST /api/auth/login` werkt ook.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Het bestand wordt naar `~/.config/snapotter/config.json` geschreven met `0600`-rechten. Op Windows volgt het `XDG_CONFIG_HOME` of `%USERPROFILE%\.config`. Wijzig de locatie met `--config` of `SNAPOTTER_CONFIG`.

Flags gaan voor omgevingsvariabelen, en omgevingsvariabelen gaan voor het bestand:

| Instelling | Flag | Omgeving |
|---|---|---|
| Server-URL | `--url` | `SNAPOTTER_URL` |
| API-sleutel | `--api-key` | `SNAPOTTER_API_KEY` |

CI-runs kunnen het configuratiebestand helemaal overslaan:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Gebruik {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Een tool-id kan ook zelf de opdracht zijn, dus `snapotter resize photo.jpg` is hetzelfde als `snapotter run resize photo.jpg`.

Instellingen zijn één JSON-object, inline of als `@file`. `snapotter tools` toont de id's die deze build kent. Is de CLI ouder dan de server, geef dan een ruw pad mee met `--path image/new-tool`.

Zonder `-o` komt het resultaat in de huidige map terecht onder de bestandsnaam die de server koos. Een bestaand bestand wordt niet overschreven, tenzij `--force` wordt meegegeven.

Voortgang gaat naar stderr. Bij succes bevat stdout alleen het absolute pad van het opgeslagen bestand, dus `out=$(snapotter resize photo.jpg -s '{"width":100}')` werkt.

### Pipelines {#pipelines}

Het pipeline-endpoint van de API accepteert dezelfde upload, dus `run` kan het aansturen:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Jobs in de wachtrij {#queued-jobs}

Langlopende tools, en elke tool waarvan het synchrone venster verloopt, antwoorden met `202`. De CLI pollt `GET /api/v1/jobs/:jobId` tot de job is afgerond. Gebruik `--timeout` om die wachttijd te begrenzen (standaard 300 seconden) en `--request-timeout` voor elk HTTP-verzoek (standaard 120 seconden).

Als een wachttijd verloopt, kan de job nog bezig zijn. De fout bevat het id:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON-modus {#json-mode}

`--json` schrijft één object naar stdout en onderdrukt de voortgang. Ook fouten komen terug als JSON, met de exitcode erin.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Vorm bij succes:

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

Vorm bij een fout:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Exitcodes {#exit-codes}

| Code | Betekenis |
|---|---|
| 0 | Succes |
| 1 | Onverwachte fout |
| 2 | Gebruiksfout (ongeldige flag, ontbrekend bestand, onbekende tool) |
| 3 | Configuratiefout (geen URL of API-sleutel) |
| 4 | Authenticatie mislukt |
| 5 | Server- of netwerkfout |
| 6 | De job is mislukt of geannuleerd |
| 7 | Time-out bij het volgen van de job |

## Beperkingen {#limits}

- Eén bestand per aanroep, tenzij de tool er meer accepteert; geef alle bestanden na het tool-id mee en de CLI verstuurt ze als afzonderlijke `file`-delen.
- Batchbewerkingen (`/batch`) en bewerkingen in de bestandsbibliotheek worden nog niet ondersteund.
- Het hele bestand wordt vóór het uploaden in het geheugen gelezen, dus zeer grote video's kun je voorlopig beter met `curl` versturen.

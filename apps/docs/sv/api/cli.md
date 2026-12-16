---
description: "Kommandoradsklient för en egenhostad SnapOtter-server. Installation, konfiguration, kommandon, JSON-läge och avslutningskoder."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 972178efd522
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Kommandoradsklient för en egenhostad SnapOtter-server. Den laddar upp en fil till ett verktyg, följer jobbet (synkront `200` eller köat `202`) och sparar resultatet, så att skript och CI-jobb inte behöver bygga multipart-förfrågningar med curl.

CLI:t är en tunn klient ovanpå det publika API:t. Det innehåller inte bild-, medie- eller dokumentmotorerna.

## Installation {#install}

Paketet är inte publicerat på npm. Kör det från en checkout, eller länka det efter bygget.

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

Kräver Node 22.22 eller senare.

## Konfiguration {#configure}

Skapa en API-nyckel i SnapOtter under Settings > API Keys. En sessionstoken från `POST /api/auth/login` fungerar också.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Filen skrivs till `~/.config/snapotter/config.json` med behörigheterna `0600`. På Windows följer den `XDG_CONFIG_HOME` eller `%USERPROFILE%\.config`. Ändra platsen med `--config` eller `SNAPOTTER_CONFIG`.

Flaggor går före miljövariabler, och miljövariabler går före filen:

| Inställning | Flagga | Miljövariabel |
|---|---|---|
| Server-URL | `--url` | `SNAPOTTER_URL` |
| API-nyckel | `--api-key` | `SNAPOTTER_API_KEY` |

CI-körningar kan helt hoppa över konfigurationsfilen:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Användning {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Ett verktygs-id kan också vara kommandot, så `snapotter resize photo.jpg` är samma sak som `snapotter run resize photo.jpg`.

Inställningar är ett enda JSON-objekt, inline eller som `@file`. `snapotter tools` listar de id:n som det här bygget känner till. Om CLI:t är äldre än servern skickar du en rå sökväg med `--path image/new-tool`.

Utan `-o` hamnar resultatet i den aktuella katalogen under det filnamn som servern valde. En befintlig fil skrivs inte över om inte `--force` anges.

Förlopp skrivs till stderr. Vid lyckat resultat innehåller stdout bara den sparade filens absoluta sökväg, så `out=$(snapotter resize photo.jpg -s '{"width":100}')` fungerar.

### Pipelines {#pipelines}

API:ts pipeline-endpoint tar emot samma uppladdning, så `run` kan styra den:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Köade jobb {#queued-jobs}

Långa verktyg, och alla verktyg vars synkrona tidsfönster löper ut, svarar `202`. CLI:t pollar `GET /api/v1/jobs/:jobId` tills jobbet är klart. Använd `--timeout` för att begränsa väntetiden (standard 300 sekunder) och `--request-timeout` för varje HTTP-förfrågan (standard 120 sekunder).

När en väntan når tidsgränsen kan jobbet fortfarande köras. Felet innehåller id:t:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON-läge {#json-mode}

`--json` skriver ut ett enda objekt på stdout och döljer förloppet. Även fel returneras som JSON, med avslutningskoden inuti.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Format vid lyckat resultat:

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

Format vid fel:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Avslutningskoder {#exit-codes}

| Kod | Betydelse |
|---|---|
| 0 | Lyckades |
| 1 | Oväntat fel |
| 2 | Användningsfel (felaktig flagga, saknad fil, okänt verktyg) |
| 3 | Konfigurationsfel (ingen URL eller API-nyckel) |
| 4 | Autentiseringen misslyckades |
| 5 | Server- eller nätverksfel |
| 6 | Jobbet misslyckades eller avbröts |
| 7 | Tidsgränsen nåddes vid uppföljning av jobbet |

## Begränsningar {#limits}

- En fil per anrop om inte verktyget tar emot fler; ange alla filer efter verktygs-id:t så skickar CLI:t dem som separata `file`-delar.
- Batch (`/batch`) och filbiblioteksåtgärder stöds inte ännu.
- Hela filen läses in i minnet före uppladdningen, så mycket stora videor skickas tills vidare bättre med `curl`.

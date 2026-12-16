---
description: "Client a riga di comando per un server SnapOtter self-hosted. Installazione, configurazione, comandi, modalità JSON e codici di uscita."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: f722f81b08c9
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Client a riga di comando per un server SnapOtter self-hosted. Carica un file su uno strumento, segue il job (sincrono `200` o in coda `202`) e salva il risultato, così script e job CI non devono comporre richieste multipart con curl.

La CLI è un client leggero sopra l'API pubblica. Non include i motori per immagini, media o documenti.

## Installazione {#install}

Il pacchetto non è pubblicato su npm. Eseguilo da un checkout, oppure collegalo dopo la build.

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

Richiede Node 22.22 o successivo.

## Configurazione {#configure}

Crea una chiave API in SnapOtter in Settings > API Keys. Funziona anche un token di sessione ottenuto da `POST /api/auth/login`.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Il file viene scritto in `~/.config/snapotter/config.json` con permessi `0600`. Su Windows segue `XDG_CONFIG_HOME` o `%USERPROFILE%\.config`. Cambia la posizione con `--config` o `SNAPOTTER_CONFIG`.

I flag prevalgono sull'ambiente, e l'ambiente prevale sul file:

| Impostazione | Flag | Ambiente |
|---|---|---|
| URL del server | `--url` | `SNAPOTTER_URL` |
| Chiave API | `--api-key` | `SNAPOTTER_API_KEY` |

Le esecuzioni CI possono fare del tutto a meno del file di configurazione:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Utilizzo {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Anche l'id di uno strumento può essere il comando, quindi `snapotter resize photo.jpg` equivale a `snapotter run resize photo.jpg`.

Le impostazioni sono un singolo oggetto JSON, inline o come `@file`. `snapotter tools` elenca gli id noti a questa build. Se la CLI è più vecchia del server, passa un percorso grezzo con `--path image/new-tool`.

Senza `-o`, il risultato finisce nella directory corrente con il nome file scelto dal server. Un file esistente non viene sovrascritto a meno che non si passi `--force`.

L'avanzamento va su stderr. In caso di successo, stdout contiene solo il percorso assoluto del file salvato, quindi `out=$(snapotter resize photo.jpg -s '{"width":100}')` funziona.

### Pipeline {#pipelines}

L'endpoint pipeline dell'API accetta lo stesso upload, quindi `run` può pilotarlo:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Job in coda {#queued-jobs}

Gli strumenti lunghi, e qualsiasi strumento la cui finestra sincrona scade, rispondono `202`. La CLI interroga `GET /api/v1/jobs/:jobId` finché il job non si conclude. Usa `--timeout` per limitare l'attesa (predefinito 300 secondi) e `--request-timeout` per ogni richiesta HTTP (predefinito 120 secondi).

Quando un'attesa scade, il job potrebbe essere ancora in esecuzione. L'errore riporta l'id:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Modalità JSON {#json-mode}

`--json` stampa un solo oggetto su stdout e sopprime l'avanzamento. Anche gli errori tornano come JSON, con il codice di uscita all'interno.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Formato in caso di successo:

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

Formato in caso di errore:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Codici di uscita {#exit-codes}

| Codice | Significato |
|---|---|
| 0 | Successo |
| 1 | Errore imprevisto |
| 2 | Errore di utilizzo (flag errato, file mancante, strumento sconosciuto) |
| 3 | Errore di configurazione (URL o chiave API mancante) |
| 4 | Autenticazione non riuscita |
| 5 | Errore del server o di rete |
| 6 | Il job è fallito o è stato annullato |
| 7 | Timeout durante il monitoraggio del job |

## Limiti {#limits}

- Un file per invocazione, a meno che lo strumento non ne accetti di più; passa tutti i file dopo l'id dello strumento e la CLI li invia come parti `file` separate.
- Le operazioni batch (`/batch`) e della libreria file non sono ancora supportate.
- L'intero file viene letto in memoria prima dell'upload, quindi per ora è meglio inviare i video molto grandi con `curl`.

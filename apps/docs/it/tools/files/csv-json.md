---
description: "Converte tra CSV e JSON, in entrambe le direzioni."
i18n_source_hash: 5b24abf5e9d2
i18n_provenance: human
i18n_output_hash: 05fd31682f92
---

# CSV in JSON {#csv-to-json}

Converte tra i formati CSV e JSON in entrambe le direzioni. Carica un file CSV o TSV per ottenere un array JSON di oggetti, oppure carica JSON (un array di oggetti, o un oggetto che ne contiene uno) per ottenere un file CSV.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/csv-json`

Accetta dati form multipart con un file CSV, TSV o JSON e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| pretty | boolean | No | `true` | Formatta l'output JSON con indentazione |

## Esempio di richiesta {#example-request}

CSV to JSON:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.csv" \
  -F 'settings={"pretty": true}'
```

JSON to CSV:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.json" \
  -F 'settings={}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/users.json",
  "originalSize": 1500,
  "processedSize": 2200
}
```

## Note {#notes}

- La direzione della conversione viene rilevata automaticamente dall'estensione del file di input: `.csv` o `.tsv` produce `.json`, e `.json` produce `.csv`.
- Il parametro `pretty` influisce solo sull'output JSON. Quando impostato su `false`, l'output è una stringa JSON compatta su una sola riga.
- L'input JSON può essere un array di oggetti, un oggetto con una sola chiave che contiene un array simile (come `{"data": [...]}`) o un oggetto piatto di valori scalari. Ogni oggetto diventa una riga e ogni chiave diventa un'intestazione di colonna. Un oggetto piatto produce una tabella a due colonne `key,value`. Gli oggetti con più chiavi di primo livello e gli array vuoti vengono rifiutati.
- I file TSV (valori separati da tabulazioni) sono supportati insieme a CSV.

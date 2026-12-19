---
description: "Riduci la dimensione del file immagine per livello di qualità o verso una dimensione file di destinazione."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 08d17a0d5ad2
i18n_hash_version: 2
---

# Comprimi Immagine {#compress}

Riduci la dimensione del file immagine specificando un livello di qualità o una dimensione file di destinazione in kilobyte. Lo strumento usa una ricerca binaria iterativa per raggiungere con precisione le dimensioni di destinazione.

Le dimensioni di destinazione contano 1 KB come 1000 byte, come fanno i moduli di caricamento, quindi una destinazione di 20 KB non restituisce mai più di 20.000 byte. Per i formati con impostazione di qualità, lo strumento abbassa prima la qualità e poi riduce l'immagine passo dopo passo, riportando larghezza e altezza finali in `resizedTo`. Il PNG animato (APNG) non ha un'impostazione di qualità, quindi la modalità dimensione di destinazione mantiene prima meno fotogrammi (accorpando i ritardi scartati nei fotogrammi mantenuti affinché la durata totale resti invariata) e solo dopo ridimensiona i fotogrammi; anche GIF non ha un'impostazione di qualità e viene ridimensionato direttamente. Se nemmeno il passo più piccolo raggiunge la destinazione, la richiesta fallisce con un messaggio che lo indica.

La modalità dimensione minima funziona al contrario. Alcuni moduli di caricamento rifiutano un file troppo piccolo. Imposta `mode` su `minSize` e `minSizeKb` sulla soglia minima: lo strumento mantiene un file che la supera già, poi aumenta la qualità, quindi ingrandisce entro i limiti delle dimensioni e infine riempie un JPEG con un segmento di commento. La risposta riporta `minSizeAlreadyAbove` quando l'input era già abbastanza grande, `minSizeUpscaledTo` quando l'immagine è stata ingrandita e `minSizePadded` quando è stato aggiunto il riempimento.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/compress`

Accetta dati di form multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Modalità di compressione: `quality`, `targetSize` o `minSize` |
| quality | number | No | `80` | Livello di qualità (1-100). Usato quando la modalità è `quality`. |
| targetSizeKb | number | No | - | Dimensione file di destinazione in kilobyte. Usata quando la modalità è `targetSize`. |
| minSizeKb | number | No | - | Dimensione minima del file in KB (1 KB = 1000 byte). Obbligatoria quando la modalità è `minSize`. |

## Esempio di richiesta {#example-request}

Comprimi a qualità 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Comprimi a una dimensione di destinazione di 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Note {#notes}

- In modalità `quality`, valori più bassi producono file più piccoli con più artefatti di compressione. Un valore di 80 è un buon predefinito per l'uso web.
- In modalità `targetSize`, il motore esegue una compressione iterativa per avvicinarsi il più possibile alla destinazione senza superarla. Per il PNG animato (APNG), privo di impostazione di qualità, riduce prima il numero di fotogrammi lasciando invariata la durata totale (accorpando i ritardi scartati nei fotogrammi mantenuti) e solo dopo ridimensiona i fotogrammi; `resizedTo` viene riportato solo quando le dimensioni vengono ridotte.
- In modalità `minSize`, lo strumento porta il file ad almeno `minSizeKb`. Un file già pari o superiore alla soglia viene restituito invariato. Se nessuna impostazione riesce a raggiungere la soglia, la richiesta fallisce con `MIN_SIZE_UNREACHABLE`.
- Il formato di output corrisponde al formato di input. La compressione si applica alla codifica nativa del formato (es. qualità JPEG per i file JPEG, qualità WebP per i file WebP).
- Se la qualità predefinita (80) è accettabile, puoi omettere completamente il parametro `quality`.

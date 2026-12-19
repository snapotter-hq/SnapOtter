---
description: "Imposta o controlla la risoluzione di stampa (DPI) di un'immagine."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 9588321167f1
i18n_hash_version: 2
---

# Imposta DPI Immagine {#image-dpi}

Imposta la risoluzione di stampa memorizzata in un'immagine, oppure ricampiona i suoi pixel in modo che mantenga la stessa dimensione fisica a una nuova risoluzione. La risposta riporta anche la densità che il file aveva prima della modifica.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Accetta dati di form multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | Risoluzione di stampa in punti per pollice (1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly` modifica solo il tag; `resample` scala i pixel in modo che la dimensione di stampa resti la stessa |

### Modalità {#modes}

- `metadataOnly` scrive un nuovo tag di densità e non tocca alcun pixel. La dimensione di stampa cambia, il numero di pixel no.
- `resample` scala i pixel per mantenere la dimensione fisica alla nuova risoluzione. Se l'input non ha densità, non c'è una dimensione fisica da preservare, quindi lo strumento scrive il tag senza ricampionare.

Un JPEG di 3000 x 2000 con tag a 72 DPI viene stampato a 41,7 x 27,8 pollici. Ricampionarlo a 300 DPI richiederebbe 12.500 x 8.333 pixel, oltre il limite di 67.108.864 pixel, quindi la direzione utile è verso il basso. Ricampionare quel file a 36 DPI dà 1.500 x 1.000 pixel e mantiene la stessa dimensione di stampa.

PNG, JPEG e TIFF memorizzano una densità. WebP, GIF, AVIF e JXL scartano il valore in silenzio, quindi lo strumento li rifiuta con `DPI_UNSUPPORTED_FORMAT`.

Un TIFF multipagina mantiene tutte le pagine in modalità `metadataOnly`. `resample` viene rifiutato per una pila di pagine perché il tag di densità è globale, e la richiesta fallisce con `INVALID_SETTINGS`.

Un APNG animato viene rifiutato perché cambiarne la densità appiattirebbe l'animazione in un solo fotogramma. Convertilo prima in un PNG statico.

## Esempio di richiesta {#example-request}

Imposta il tag a 300 DPI senza toccare i pixel:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` è `null` quando l'input non aveva densità.
- `resampled` è `true` solo quando `mode` era `resample` e i pixel sono stati scalati.

## Note {#notes}

- `metadataOnly` è l'impostazione predefinita sicura: non cambia mai i pixel e non ricomprime mai l'immagine.
- Il ricampionamento rispetta anche il limite di 16.383 pixel per lato e il limite di pixel in output, e fallisce con `RESULT_TOO_LARGE` quando l'immagine scalata supererebbe uno dei due.
- La densità massima è 2400 DPI.
- L'output mantiene il formato di input.

---
description: "Trova il bordo della pagina in una foto, correggi la prospettiva e salva la pagina come scansione piatta."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 9004aaf62ffb
i18n_hash_version: 2
---

# Scansiona documento {#document-scanner}

Trasforma la foto di una pagina scattata con il telefono in una scansione piatta. Lo strumento trova il bordo della pagina, rimuove la prospettiva e restituisce la pagina come un rettangolo dritto. Puoi anche impostare tu stesso i quattro angoli della pagina.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Accetta dati di un modulo multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| corners | array | No | - | Quattro angoli della pagina. Ogni angolo è un oggetto `{ "x": number, "y": number }` con valori da 0 a 100, come percentuali dell'inquadratura. Se non imposti `corners`, lo strumento trova il bordo della pagina |
| mode | string | No | `"color"` | Colori di output: `color`, `grayscale` o `black-white` |
| maxDimension | integer | No | `2400` | Lato più lungo della scansione, in pixel (400-6000). Una pagina più piccola mantiene le sue dimensioni |

### Modalità {#modes}

| Modalità | Risultato |
|------|--------|
| `color` | Mantiene i colori della foto |
| `grayscale` | Converte la pagina in toni di grigio |
| `black-white` | Converte ogni pixel in nero o bianco. Lo strumento calcola la soglia a partire dalla pagina, così il testo resta leggibile su uno sfondo grigio o giallo |

## Esempio di richiesta {#example-request}

Trovare automaticamente il bordo della pagina:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Impostare tu stesso gli angoli della pagina, come percentuali dell'inquadratura:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` e `height` sono le dimensioni della scansione, in pixel.
- `detected` è `true` quando lo strumento ha trovato il bordo della pagina. È `false` quando lo strumento non ha trovato un bordo della pagina, e anche quando imposti `corners`.
- `corners` sono gli angoli usati dallo strumento, nell'ordine in alto a sinistra, in alto a destra, in basso a destra, in basso a sinistra. I valori sono frazioni dell'inquadratura da 0 a 1, non percentuali. Per usarli di nuovo come impostazione `corners`, moltiplica ogni valore per 100.

## Note {#notes}

- Il rilevamento automatico funziona meglio quando la pagina si trova davanti a uno sfondo uniforme con una luminosità diversa, ad esempio una pagina bianca su un tavolo scuro.
- Quando lo strumento non trova un bordo della pagina, usa l'intera inquadratura. La richiesta non fallisce e `detected` è `false`. Per ottenere un risultato migliore, imposta tu stesso `corners`.
- Puoi indicare i quattro angoli in qualsiasi ordine. Lo strumento li dispone nell'ordine in alto a sinistra, in alto a destra, in basso a destra, in basso a sinistra.
- I quattro angoli devono essere punti diversi e devono formare una figura convessa. Ogni lato deve essere almeno il 2% dell'inquadratura e la figura deve coprire almeno il 2% dell'inquadratura. In caso contrario, la richiesta fallisce con un errore `400`.
- Le dimensioni di output dipendono dai bordi della pagina nella foto. Lo strumento riduce la scansione finché il suo lato più lungo non supera `maxDimension`. Lo strumento non ingrandisce una scansione.
- Se la scansione ha più pixel di [`MAX_RESIZE_OUTPUT_PIXELS`](/it/guide/configuration#env-max-resize-output-pixels), la richiesta fallisce con un errore `400`.
- L'orientamento EXIF viene applicato prima del rilevamento, quindi i valori degli angoli si riferiscono alla foto raddrizzata.
- Le aree trasparenti diventano bianche. Il formato di output è lo stesso del formato di input.

---
description: "Estrae le immagini che un PDF incorpora alla loro risoluzione originale."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 52cebd4d837a
i18n_hash_version: 2
---

# Estrai immagini da PDF {#extract-pdf-images}

Estrae gli oggetti immagine salvati dentro un PDF come file immagine separati, alla risoluzione con cui l'editore li ha incorporati. È diverso da [PDF in immagine](/it/tools/pdf/pdf-to-image): quello strumento rasterizza intere pagine al DPI che scegli, mentre questo restituisce le immagini originali e lascia indietro l'impaginazione.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Accetta dati di form multipart con un file PDF e un campo JSON `settings` facoltativo.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| pages | string | No | `"all"` | Pagine da leggere: `all` o un elenco come `1-3, 5, 8-10` |
| minSize | integer | No | `0` | Salta le immagini più strette o più basse di questi pixel (0-16383). 0 mantiene ogni dimensione |
| format | string | No | `"original"` | `original` mantiene i byte salvati nel PDF. `png` o `jpg` ricodifica ogni immagine |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Note {#notes}

- Un'immagine è spesso più oggetti immagine nel file, perché una maschera morbida (trasparenza) è un secondo oggetto. Le maschere vengono unite al canale alfa dell'immagine, così ogni immagine visibile esce una sola volta.
- Un'immagine inserita su più pagine viene estratta una volta. `duplicates` conta le ripetizioni saltate.
- `original` mantiene i byte dell'editore quando sono utilizzabili da soli. I flussi CMYK, i colori indicizzati, le maschere morbide e i formati di flusso che un visualizzatore non apre vengono decodificati e scritti come PNG.
- L'output è uno ZIP quando viene estratta più di un'immagine. Una singola immagine torna come quel file immagine.
- Ogni immagine è limitata a 100 megapixel, e un'esecuzione si ferma a 1000 immagini o 512 MB di dati immagine.
- Questo strumento richiede PyMuPDF nell'immagine del server. È incluso nell'immagine ufficiale, e l'API risponde `503 ENGINE_UNAVAILABLE` quando una build personalizzata lo omette.

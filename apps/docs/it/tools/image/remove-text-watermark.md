---
description: "Cancella automaticamente le filigrane di testo dalle immagini, da aree fisse salvate come preset o rilevando il testo con OCR, poi riempie il vuoto con l'inpainting LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 9f47dac5f8aa
i18n_hash_version: 2
---

# Rimuovi filigrana di testo {#remove-text-watermark}

Costruisce da solo la maschera di cancellazione e la riempie con lo stesso inpainting LaMa usato da Cancella oggetto. Non c'è nulla da dipingere a mano, quindi funziona su un intero lotto e tramite l'API.

Ci sono due modi per indicare dove si trova la filigrana, e si possono combinare:

- **Aree fisse.** Un rettangolo espresso come frazioni dell'immagine, per esempio l'angolo in basso a destra. La stessa area si adatta a ogni dimensione di foto, quindi un preset salvato copre un fornitore la cui filigrana sta sempre nello stesso punto.
- **Rilevamento.** L'OCR trova il testo e viene cancellato solo quello. Con le aree impostate, il rilevamento resta al loro interno, così non tocca le etichette di prodotto altrove nell'inquadratura.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Elaborazione:** Asincrona (restituisce 202, interroga `/api/v1/jobs/{jobId}/progress` per lo stato via SSE)

**Bundle del modello:** `object-eraser-colorize` (1-2 GB), richiesto. I rilevatori `balanced` e `best` richiedono anche il pacchetto `ocr`. Il rilevatore `fast` usa Tesseract, incluso nell'immagine.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| file | file | Sì | - | File immagine (multipart) |
| regions | array | No | `[]` | Fino a 8 rettangoli `{x, y, width, height}`, ciascuno come frazione da 0 a 1 dell'immagine, misurata dall'alto a sinistra. Necessario a meno che `detect` sia attivo |
| detect | boolean | No | `false` | `false` cancella le aree così come disegnate. `true` trova il testo con l'OCR e cancella solo quello, all'interno delle aree se ne sono indicate |
| sensitivity | integer | No | `50` | 0-100. Valori più alti cancellano anche il testo di cui il rilevatore è meno sicuro. Vale per il rilevatore `fast`, che riporta una confidenza per parola |
| padding | integer | No | `20` | 0-100. Percentuale dell'altezza di ogni riquadro di testo aggiunta su ogni lato prima della cancellazione, per coprire bordi sfumati e anti-aliasing |
| detector | string | No | `"fast"` | `fast`, `balanced` o `best` |
| language | string | No | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` o `ar`. `fast` supporta `en`, `de`, `fr`, `es`, `zh` e `ja` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp` o `avif` |
| quality | integer | No | `95` | Qualità di output per `jpeg`, `webp` e `avif` (1-100). PNG è sempre senza perdita |

## Esempio di richiesta {#example-request}

Una filigrana fissa nell'angolo in basso a destra di ogni foto:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Rilevamento limitato alla fascia inferiore:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Risposta {#response}

### Risposta iniziale (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Risultato finale (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Preset e lotti {#presets-and-batches}

Nella pagina dello strumento, **Preset** salva le aree e ogni altra impostazione con un nome. Poiché le aree sono frazioni dell'immagine, un preset creato su una foto si adatta a qualsiasi altra dimensione. Aggiungi più file per eseguirli come lotto, oppure chiama l'endpoint una volta per file da un flusso di lavoro come n8n.

## Note {#notes}

- Richiede il bundle di funzionalità **object-eraser-colorize**. Restituisce `409` con il codice `FEATURE_NOT_INSTALLED` se non è installato. `balanced` e `best` restituiscono `503` quando manca il pacchetto OCR.
- Quando il rilevamento non trova testo, l'immagine torna invariata con un `warning` nel risultato.
- Un riquadro rilevato conta come interno a una regione quando almeno metà della sua area vi rientra. Una parola a cavallo del bordo della regione viene mantenuta se la maggior parte cade all'interno.
- Il rilevamento legge l'intera immagine una volta e filtra per area in seguito. Filigrane molto tenui o molto stilizzate possono sfuggire all'OCR, quindi abbassa la soglia di sensibilità (alza `sensitivity`) oppure usa le aree fisse in questi casi.
- I file GIF, WebP e APNG animati e i TIFF multipagina vengono rifiutati con un `400` e il codice `MULTI_FRAME_UNSUPPORTED`. Dividi prima il file in immagini separate.
- Usa l'inpainting LaMa veloce. La modalità diffusion ad alta qualità di Cancella oggetto non è disponibile qui.

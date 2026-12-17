---
description: "Ritaglia le foto di prodotto da studio attorno all'oggetto e alza l'esposizione immagine per immagine, usando la rimozione dello sfondo con IA per il ritaglio."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 9ab84d8804f1
i18n_hash_version: 2
---

# Rifinitura foto prodotto {#product-photo-finish}

Trova l'oggetto in una foto di prodotto da studio, lo ritaglia con un margine e alza l'esposizione di ogni immagine. È pensato per tutto ciò che è stato fotografato su un fondale da studio uniforme: il ritaglio segue l'oggetto e non lo sfondo, quindi sfondi sfumati, ombre morbide e oggetti di scena che toccano il bordo dell'inquadratura non lo disorientano come può accadere con Auto Trim di Smart Crop.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Elaborazione:** Asincrona (restituisce 202, interroga `/api/v1/jobs/{jobId}/progress` per lo stato via SSE)

**Bundle del modello:** `background-removal` (4-5 GB), richiesto per ogni immagine

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| file | file | Sì | - | File immagine (multipart) |
| margin | integer | No | `6` | Spazio mantenuto attorno all'oggetto, come percentuale delle dimensioni dell'oggetto, suddivisa tra i due lati (0-50). Il valore predefinito lascia il 3% per lato. Stesso significato del margine nella modalità di rifilatura di Smart Crop |
| liftStrength | number | No | `1` | Moltiplicatore del sollevamento di esposizione (0-2). `0` lascia l'esposizione invariata e `1` è la regola calibrata |
| backdrop | string | No | `"keep"` | `keep` lascia lo sfondo originale nel ritaglio. `color` appiattisce l'oggetto su `backgroundColor` |
| backgroundColor | string | No | `"#ffffff"` | Colore esadecimale a sei cifre usato quando `backdrop` è `color` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp` o `avif` |
| quality | integer | No | `95` | Qualità di output per `jpeg`, `webp` e `avif` (1-100). PNG è sempre senza perdita |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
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
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Come funziona {#how-it-works}

1. La rimozione dello sfondo fornisce una maschera a piena risoluzione. Il riquadro attorno a ogni pixel con alfa pari o superiore a 40 è l'oggetto. I pixel più tenui, come un'ombra, restano fuori.
2. Il riquadro si allarga di `margin` e viene tagliato dalla foto originale, quindi il margine è sfondo reale e non una tela riempita.
3. La mediana del bordo e la luminanza media del centro vengono misurate su una versione ridotta.
4. Un sollevamento gamma viene applicato a piena risoluzione: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Gli oggetti scuri ricevono il sollevamento più forte e la porcellana chiara si muove appena. `liftStrength` regola quanto la gamma si allontana da 1.
5. Uno sfondo con mediana del bordo inferiore a 60 è considerato nero. Non viene mai schiarito. Un piccolo spostamento del punto del nero, un quarto del cammino verso il livello dello sfondo e mai oltre 20, approfondisce i neri mantenendo un po' di grigio.
6. Con `backdrop` impostato su `color`, l'oggetto viene appiattito sul colore scelto.

## Note {#notes}

- Richiede il bundle di funzionalità **background-removal**. Restituisce `409` con il codice `FEATURE_NOT_INSTALLED` se non è installato.
- Il job fallisce con un errore di input quando nell'immagine non viene trovato alcun oggetto.
- I file GIF, WebP e APNG animati e i TIFF multipagina vengono rifiutati con un `400` e il codice `MULTI_FRAME_UNSUPPORTED`, perché lo strumento rifinisce un'immagine alla volta. Dividi prima il file in immagini separate.
- Un PNG o TIFF a 16 bit resta a 16 bit quando il formato di output è PNG e `backdrop` è `keep`. Con uno sfondo a tinta unita, o con output JPEG, WebP o AVIF, il risultato è a 8 bit.
- Tutto tranne margine, intensità del sollevamento, sfondo e formato di output viene ricavato per ogni immagine. I valori predefiniti sono stati calibrati su un solo insieme di foto da studio ritoccate a mano, quindi usa `liftStrength` a piacere.

---
description: "Posiziona un design su un template di telefono, laptop, poster, tazza o maglietta con una deformazione prospettica, oppure sulla tua immagine template."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: c648297957eb
i18n_hash_version: 2
---

# Generatore di mockup {#mockup-generator}

Posiziona un design su un template di prodotto. Il design viene deformato sull'area dello schermo o di stampa del template con una trasformazione prospettica, quindi composto con ombra e sfondo opzionali. I template integrati includono telefoni, tablet, laptop, un monitor, poster, una tazza e una maglietta. La modalità custom accetta la tua immagine template e i quattro angoli dell'area di stampa.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Accetta dati di modulo multipart con un file immagine (il design) e un campo JSON `settings`. In modalità custom, invia due file immagine: prima il design, poi la tua immagine template.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| template | string | No | `"iphone"` | ID di un template integrato, oppure `"custom"` |
| customCorners | array | No | rettangolo con margine del 10% | Quattro punti `{x, y}`, ciascuno 0-1, come frazioni dell'immagine template, in senso orario dall'alto a sinistra. Solo modalità custom |
| fit | string | No | `"cover"` | Come il design riempie l'area di stampa: `cover`, `contain` o `stretch` |
| backgroundType | string | No | `"transparent"` | `transparent`, `solid`, `linear-gradient` o `radial-gradient` |
| backgroundColor | string | No | `"#f3f4f6"` | Colore esadecimale per lo sfondo pieno |
| gradientStops | array | No | gradiente viola | Due o più stop `{color, position}` (posizione 0-100) |
| gradientAngle | number | No | `135` | Angolo del gradiente lineare (0-360) |
| padding | integer | No | `0` | Spazio attorno al mockup in pixel (0-256) |
| shadowPreset | string | No | `"none"` | `none`, `subtle`, `medium` o `dramatic` |
| outputFormat | string | No | `"png"` | `png`, `jpeg` o `webp` |

ID dei template integrati: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Template custom:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Note {#notes}

- `designCorners` indica la posizione in pixel di output dei quattro angoli del design (alto a sinistra, alto a destra, basso a destra, basso a sinistra), dopo l'applicazione di padding e ombra.
- I quattro angoli custom devono formare una forma convessa in quell'ordine. Una forma a farfalla o concava viene rifiutata con un 400.
- I template della tazza e della maglietta usano un'area di stampa piatta con ombreggiatura leggera. Il design non segue la curvatura della tazza.
- Con `contain`, qualsiasi parte non coperta dello schermo di un dispositivo resta nera e qualsiasi parte non coperta di un'area di stampa mostra il prodotto.
- Le dimensioni di output seguono il template (o la tua immagine template) più padding e ombra, e sono soggette agli stessi limiti di output di Resize.

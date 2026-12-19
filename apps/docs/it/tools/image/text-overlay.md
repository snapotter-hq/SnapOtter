---
description: "Aggiunge sovrapposizioni di testo stilizzate con ombre esterne e riquadri di sfondo."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 0219c2226446
i18n_hash_version: 2
---

# Sovrapposizione di testo {#text-overlay}

Aggiunge testo stilizzato alle immagini con ombra esterna e riquadro di sfondo semitrasparente opzionali. Adatto per titoli, didascalie o annotazioni sulle foto.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Accetta dati di form multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| text | string | Sì | - | Testo da sovrapporre. Non esiste un limite di lunghezza fisso; la dimensione del payload delle impostazioni è il limite. |
| fontSize | number | No | `48` | Dimensione del carattere in pixel (da 8 a 200) |
| color | string | No | `"#FFFFFF"` | Colore del testo in formato esadecimale (`#RRGGBB`) |
| position | string | No | `"bottom"` | Posizionamento: `top`, `center`, `bottom`, oppure `custom` per collocare il testo in `x` e `y` |
| x | number | No | `50` | Centro orizzontale del blocco di testo come percentuale della larghezza dell'immagine (da 0 a 100). Usato solo quando `position` è `custom` |
| y | number | No | `50` | Centro verticale del blocco di testo come percentuale dell'altezza dell'immagine (da 0 a 100). Usato solo quando `position` è `custom` |
| wrap | boolean | No | `true` | Manda a capo il testo lungo su più righe |
| maxWidth | number | No | `90` | Larghezza massima di una riga mandata a capo, come percentuale della larghezza dell'immagine (da 10 a 100) |
| backgroundBox | boolean | No | `false` | Mostra un rettangolo di sfondo semitrasparente dietro il testo |
| backgroundColor | string | No | `"#000000"` | Colore del riquadro di sfondo in formato esadecimale (`#RRGGBB`) |
| shadow | boolean | No | `true` | Applica un'ombra esterna dietro il testo |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Posizionato in modo personalizzato, con a capo a metà della larghezza dell'immagine:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Con un riquadro di sfondo:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Note {#notes}

- Con `top`, `center` o `bottom`, il testo è centrato orizzontalmente. `top` e `bottom` mantengono dal bordo un margine pari alla dimensione del carattere.
- Con `custom`, il blocco è centrato su `x` e `y` e mantenuto dentro l'immagine quando ci sta.
- Le righe mandate a capo sono centrate. Una singola parola più larga di `maxWidth` viene spezzata tra i caratteri.
- L'ombra esterna usa uno scostamento di 2px con sfocatura di 3px al 70% di opacità nera.
- Il riquadro di sfondo copre l'intera larghezza dell'immagine al 70% di opacità e include il blocco di testo più un margine interno di 0,4 volte la dimensione del carattere sopra e sotto.
- Il testo viene renderizzato con il carattere sans-serif predefinito del server.
- Gli input GIF e WebP animati ricevono il testo su ogni fotogramma.
- Il testo che verrebbe renderizzato oltre 32767 pixel su un lato viene rifiutato con un 400. Usa una dimensione del carattere più piccola o un testo più breve.
- Il formato di output corrisponde al formato di input. Gli input HEIC, RAW, PSD e SVG vengono decodificati automaticamente prima dell'elaborazione.

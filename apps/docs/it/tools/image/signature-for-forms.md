---
description: "Ritaglia una firma sull'inchiostro, imposta il riquadro esatto in pixel e mantienila sotto un limite in KB."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 4dd0b46d256e
i18n_hash_version: 2
---

# Firma per Moduli {#signature-for-forms}

Trasforma una foto o una scansione di una firma in un'immagine pulita e di dimensioni corrette per un modulo online. Lo strumento applica una soglia alla scansione per separare inchiostro e carta, rimuove il margine vuoto, adatta l'inchiostro a un riquadro a tua scelta e comprime il risultato sotto un limite di dimensione.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Accetta dati di form multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | Larghezza del riquadro della firma in pixel |
| height | integer | No | `60` | Altezza del riquadro della firma in pixel |
| background | string | No | `"white"` | `white` mantiene uno sfondo bianco opaco; `transparent` mantiene solo l'inchiostro e forza l'output PNG |
| format | string | No | `"png"` | `png` o `jpeg`. Uno sfondo trasparente restituisce sempre PNG |
| maxSizeKb | number | No | `10` | Dimensione massima del file che lo strumento può restituire, in KB (1 KB = 1000 byte), fino a 10240 |
| threshold | integer | No | `180` | Punto di taglio da 1 a 254. I pixel più scuri contano come inchiostro |

### Cosa fa lo strumento {#what-the-tool-does}

- Appiattisce la trasparenza sul bianco, converte l'immagine in scala di grigi e applica una soglia a `threshold`.
- Trova il riquadro dell'inchiostro e ritaglia la carta circostante.
- Adatta l'inchiostro ritagliato al riquadro `width` x `height` senza stirarlo, così il rapporto d'aspetto resta invariato. Il resto del riquadro rimane bianco o trasparente.
- Comprime il risultato sotto `maxSizeKb` senza rimpicciolire il riquadro.

## Esempio di richiesta {#example-request}

Un PNG trasparente in un riquadro di 140 x 60, sotto i 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` riporta il riquadro dell'inchiostro prima che fosse adattato all'output.
- `formatChanged` è `true` quando una richiesta JPEG è stata sovrascritta in PNG da uno sfondo trasparente.

## Note {#notes}

- Se nessun pixel è abbastanza scuro a `threshold`, la richiesta fallisce con `NO_SIGNATURE_INK`. Aumenta la soglia o carica una scansione più scura.
- Se il riquadro non può scendere sotto `maxSizeKb` senza rimpicciolirsi, la richiesta fallisce con `TARGET_SIZE_UNREACHABLE`. Aumenta `maxSizeKb` o usa un riquadro più piccolo.
- Una richiesta `jpeg` con `background: "transparent"` restituisce PNG e imposta `formatChanged` su `true`.

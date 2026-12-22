---
description: "Ruota le immagini di qualsiasi angolo e capovolgile orizzontalmente o verticalmente."
i18n_source_hash: acd7099eef06
i18n_provenance: human
i18n_output_hash: 4d5f1a988c95
i18n_hash_version: 2
---

# Ruota e capovolgi immagine {#rotate-flip}

Ruota le immagini di un angolo arbitrario e/o capovolgile orizzontalmente o verticalmente. Le operazioni di rotazione e capovolgimento possono essere combinate in un'unica richiesta.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/rotate`

Accetta dati form multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| angle | number | No | `0` | Angolo di rotazione in gradi (in senso orario). Accetta qualsiasi valore numerico. |
| horizontal | boolean | No | `false` | Capovolgi l'immagine orizzontalmente (specchio) |
| vertical | boolean | No | `false` | Capovolgi l'immagine verticalmente |
| transparent | boolean | No | `false` | Riempie di trasparenza gli angoli aggiunti da una rotazione con un angolo non multiplo di 90 gradi. Solo le uscite PNG, WebP, AVIF, TIFF e JXL possono mantenere il canale alfa; JPEG e GIF restano neri opachi. Un colore di sfondo esplicito ha comunque la precedenza. |

## Esempio di richiesta {#example-request}

Ruota di 90 gradi in senso orario:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

Capovolgi orizzontalmente:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

Ruota e capovolgi insieme:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Note {#notes}

- La rotazione viene applicata per prima, poi le operazioni di capovolgimento.
- Le rotazioni non a 90 gradi (ad es. 45 gradi) ingrandiscono la tela per adattarsi all'immagine ruotata. Gli angoli esposti sono trasparenti quando `transparent` è true e il formato di output supporta l'alfa (PNG, WebP, AVIF, TIFF, JXL); JPEG e GIF mantengono gli angoli neri opachi.
- Valori comuni: 90, 180, 270 per rotazioni di un quarto di giro.
- L'orientamento EXIF viene applicato automaticamente prima dell'elaborazione, quindi la rotazione è relativa all'orientamento visivo.

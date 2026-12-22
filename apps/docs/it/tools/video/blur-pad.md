---
description: "Riempi le barre con una copia sfocata del video."
i18n_source_hash: e63392321f5e
i18n_provenance: machine
i18n_output_hash: 09f5685c2628
i18n_hash_version: 2
---

# Riempimento sfocato {#blur-pad}

Adatta un video a un rapporto d'aspetto di destinazione riempiendo l'area di riempimento con una copia sfocata e ridimensionata del video invece che con barre a tinta unita.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/blur-pad`

Accetta dati di form multipart con un file video e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| target | string | No | `"16:9"` | Rapporto d'aspetto di destinazione: `16:9`, `9:16`, `1:1`, `4:3`, `3:4` |
| blur | number | No | `20` | Sigma della sfocatura gaussiana per lo sfondo (2-50) |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/blur-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "16:9", "blur": 30}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 14100000
}
```

## Note {#notes}

- Valori di sfocatura più alti producono uno sfondo più morbido e astratto. Valori più bassi mantengono visibili più dettagli.
- Se la sorgente corrisponde già al rapporto di destinazione, non ci sono barre da riempire e l'output mantiene le dimensioni della sorgente.
- Per un riempimento a tinta unita, usa invece lo strumento Aspect Pad.

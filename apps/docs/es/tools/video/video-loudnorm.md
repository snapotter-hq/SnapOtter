---
description: "Normaliza el volumen de audio del vídeo a un objetivo de streaming de -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 648aff5d3106
---

# Normalizar audio del vídeo {#normalize-audio}

Normaliza el volumen de audio del vídeo a -16 LUFS, un objetivo para streaming y podcasts, mediante la medición de sonoridad EBU R128.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Acepta datos de formulario multipart con un archivo de vídeo. Esta herramienta no tiene ajustes configurables.

## Parámetros {#parameters}

Esta herramienta no tiene parámetros. Aplica la normalización de sonoridad EBU R128 a -16 LUFS a la pista de audio.

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Notas {#notes}

- Usa el filtro `loudnorm` de FFmpeg dirigido a una sonoridad integrada de -16 LUFS con un pico verdadero de -1.5 dBTP y un rango de sonoridad de 11 LU. EBU R128 es la medición de sonoridad; -16 LUFS es un objetivo para streaming y podcasts.
- La frecuencia de muestreo del audio de origen se conserva en la salida.
- Si el vídeo no tiene pista de audio, la petición devuelve un error 400.

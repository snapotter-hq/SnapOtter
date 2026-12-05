---
description: "Uniformiza el volumen a -16 LUFS para streaming y podcasts (medición de sonoridad EBU R128)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: 37716ba86b68
---

# Normalizar audio {#normalize-audio}

Uniformiza el volumen del audio a -16 LUFS mediante la normalización EBU R128, un objetivo para streaming y podcasts.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Acepta datos de formulario multipart con un archivo de audio y un campo JSON `settings`.

## Parámetros {#parameters}

Esta herramienta no tiene parámetros configurables. Aplica la normalización de sonoridad EBU R128 a -16 LUFS automáticamente.

## Solicitud de ejemplo {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Respuesta de ejemplo {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Notas {#notes}

- Usa la medición de sonoridad EBU R128, con un objetivo de -16 LUFS para streaming y podcasts.
- Ideal para podcasts, audiolibros y otro contenido de streaming donde importa un volumen constante.
- La frecuencia de muestreo de origen se conserva en la salida.
- La salida suele conservar el contenedor de entrada. La entrada AAC se escribe como M4A, y las entradas de solo decodificación no compatibles recurren a MP3.

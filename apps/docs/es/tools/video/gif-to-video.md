---
description: "Convierte un GIF animado en un vídeo MP4, WebM o MOV."
i18n_source_hash: c3737b31146d
i18n_provenance: human
i18n_output_hash: 48f8638bf4f1
---

# GIF a vídeo {#gif-to-video}

Convierte un GIF animado en un archivo de vídeo compacto MP4, WebM o MOV.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/gif-to-video`

Acepta datos de formulario multipart con un archivo GIF y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp4"` | Formato de salida: `mp4`, `webm`, `mov` |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/gif-to-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@animation.gif" \
  -F 'settings={"format": "mp4"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/animation.mp4",
  "originalSize": 8500000,
  "processedSize": 950000
}
```

## Notas {#notes}

- Convertir un GIF en vídeo normalmente reduce el tamaño de archivo entre un 80 y un 90 % manteniendo la misma calidad visual.
- Solo se aceptan archivos GIF animados. Las imágenes estáticas deben usar la herramienta Convert de imagen.
- MP4 y MOV usan codificación H.264, WebM usa VP9.

---
description: "Reduce el tamaño de archivo del vídeo con control de calidad o a un tamaño de archivo objetivo."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: ba15e9fa6d43
i18n_hash_version: 2
---

# Comprimir vídeo {#compress-video}

Reduce el tamaño de los archivos de vídeo con una intensidad de compresión configurable y una reducción opcional de resolución, o comprímelos a un tamaño de archivo objetivo para que el resultado quepa en un límite de subida.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Acepta datos de formulario multipart con un archivo de vídeo y un campo JSON `settings`. Este es un endpoint asíncrono: devuelve `202 Accepted` de inmediato y el progreso se transmite vía SSE en `GET /api/v1/jobs/{jobId}/progress`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Modo de compresión: `quality` o `targetSize` |
| quality | string | No | `"balanced"` | Intensidad de compresión: `light`, `balanced`, `strong`. Se usa cuando el modo es `quality` |
| resolution | string | No | `"original"` | Resolución de salida: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | Tamaño de archivo objetivo en KB (1 KB = 1000 bytes). Obligatorio cuando el modo es `targetSize` |

## Ejemplo de solicitud {#example-request}

Comprimir con un nivel de calidad y una resolución:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Comprimir a un objetivo de 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notas {#notes}

- El preajuste `light` conserva una calidad casi original. El preajuste `strong` reduce el tamaño de archivo de forma agresiva a costa de la fidelidad visual.
- Reducir la resolución (por ejemplo, de 4K a 720p) se combina con la compresión para lograr una reducción de tamaño considerable.
- Las actualizaciones de progreso están disponibles vía SSE en `GET /api/v1/jobs/{jobId}/progress` hasta que el trabajo se completa.
- En el modo `targetSize`, la herramienta calcula una tasa de bits de vídeo a partir del objetivo y la duración sondeada del vídeo, resta la parte de la pista de audio y codifica MP4 H.264. Mide el resultado y reintenta una vez con una tasa menor si el archivo sigue por encima; el resultado del trabajo añade entonces `targetKb` y `targetMet: true`.
- El modo objetivo siempre escribe MP4 H.264. `quality` se ignora y `resolution` sigue aplicándose.
- La interfaz web ofrece preajustes para Discord (10 MB), WhatsApp (16 MB) y correo electrónico (25 MB), que envían `targetSizeKb` de 10000, 16000 y 25000.
- Un objetivo demasiado pequeño para una imagen visible se rechaza con `TARGET_SIZE_EXCEEDED` en lugar de devolver una presentación de diapositivas. Un vídeo cuya duración no se puede sondear falla con `MEDIA_UNDECODABLE`.

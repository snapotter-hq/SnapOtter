---
description: "Amplía un vídeo 2x o 4x con Real-ESRGAN, fotograma a fotograma, conservando el audio original."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 538997b510a3
i18n_hash_version: 2
---

# Escalar video {#upscale-video}

Amplía un vídeo a 2x o 4x su tamaño. Cada fotograma pasa por el mismo modelo Real-ESRGAN que la herramienta de imagen [Ampliación de imágenes](/es/tools/image/upscale), y el vídeo se reconstruye con su tasa de fotogramas original y con el audio original copiado tal cual. Necesita una GPU.

## Requisitos {#requirements}

- La función de IA Upscale & Enhance, instalada desde Ajustes > Funciones de IA.
- Una GPU NVIDIA disponible para el sidecar de IA. En un servidor sin GPU, la herramienta se niega a iniciar (HTTP 400) en lugar de empezar un trabajo que tardaría horas por clip. La página web lo indica antes de subir el archivo. La herramienta de imagen Ampliación sigue funcionando en una CPU.
- El escalado de vídeo siempre se ejecuta en el sidecar del propio servidor, nunca en un [worker de IA remoto](/es/guide/configuration).

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Acepta datos multipart con un archivo de vídeo y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | Factor de ampliación, ya sea `2` o `4` |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Límites {#limits}

Cada límite es una variable de entorno, y `0` desactiva ese límite.

| Variable | Predeterminado | Limita |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Duración del clip en segundos |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Total de fotogramas tras la decodificación |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Ancho por alto de cada fotograma de salida (unos 4K) |

Un clip que supere un límite recibe un 400 antes de que empiece ningún trabajo. Los fotogramas permanecen en disco como archivos PNG mientras el trabajo se ejecuta, así que ten en cuenta el espacio libre del directorio temporal al aumentar estos valores. `MAX_VIDEO_DURATION_S` y el tiempo límite del trabajo se siguen aplicando además.

## Notas {#notes}

- La salida conserva el contenedor y la tasa de fotogramas del origen. Cada flujo de audio se copia sin recodificar, así que la sincronía no se mueve. Los flujos de subtítulos y de datos no se trasladan.
- La salida es H.264 de 8 bits (o el códec nativo del contenedor). Los orígenes HDR y de 10 bits salen como SDR de 8 bits.
- El progreso se informa por fotograma. El modelo se carga una vez por clip, y un sidecar ya caliente lo mantiene cargado para el siguiente.
- Un origen sin tasa de fotogramas legible responde 400.

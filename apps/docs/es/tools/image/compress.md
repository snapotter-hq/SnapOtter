---
description: "Reduce el tamaño del archivo de imagen por nivel de calidad o hasta un tamaño de archivo objetivo."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: f7fc2672f753
i18n_hash_version: 2
---

# Comprimir imagen {#compress}

Reduce el tamaño del archivo de imagen especificando un nivel de calidad o un tamaño de archivo objetivo en kilobytes. La herramienta usa búsqueda binaria iterativa para alcanzar los tamaños objetivo con precisión.

Los tamaños objetivo cuentan 1 KB como 1000 bytes, igual que los formularios de subida, así que un objetivo de 20 KB nunca devuelve más de 20.000 bytes. En los formatos con ajuste de calidad, la herramienta baja primero la calidad y después reduce la imagen paso a paso, informando el ancho y el alto finales en `resizedTo`. El PNG animado (APNG) no tiene ajuste de calidad, por lo que el modo de tamaño objetivo primero conserva menos fotogramas (sumando los retrasos descartados a los fotogramas conservados para mantener intacta la duración total) y solo después reduce el tamaño de los fotogramas; GIF tampoco tiene ajuste de calidad y se reduce directamente. Si ni siquiera el paso más pequeño alcanza el objetivo, la solicitud falla con un mensaje que lo indica.

El modo de tamaño mínimo funciona al revés. Algunos formularios de subida rechazan un archivo demasiado pequeño. Establece `mode` en `minSize` y `minSizeKb` en el mínimo: la herramienta conserva un archivo que ya lo supera, luego sube la calidad, después amplía la imagen dentro de los límites de dimensiones y, por último, rellena un JPEG con un segmento de comentario. La respuesta indica `minSizeAlreadyAbove` cuando la entrada ya era lo bastante grande, `minSizeUpscaledTo` cuando se amplió y `minSizePadded` cuando se rellenó.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/compress`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Modo de compresión: `quality`, `targetSize` o `minSize` |
| quality | number | No | `80` | Nivel de calidad (1-100). Se usa cuando el modo es `quality`. |
| targetSizeKb | number | No | - | Tamaño de archivo objetivo en kilobytes. Se usa cuando el modo es `targetSize`. |
| minSizeKb | number | No | - | Tamaño mínimo de archivo en KB (1 KB = 1000 bytes). Obligatorio cuando el modo es `minSize`. |

## Ejemplo de solicitud {#example-request}

Comprimir a calidad 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Comprimir a un tamaño objetivo de 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Notas {#notes}

- En el modo `quality`, los valores más bajos producen archivos más pequeños con más artefactos de compresión. Un valor de 80 es un buen valor predeterminado para uso web.
- En el modo `targetSize`, el motor realiza una compresión iterativa para acercarse lo máximo posible al objetivo sin superarlo. Para PNG animado (APNG), que no tiene ajuste de calidad, primero reduce la cantidad de fotogramas manteniendo la duración total sin cambios (incorporando los retrasos descartados en los fotogramas conservados) y solo después reduce los fotogramas; `resizedTo` solo se informa cuando se reducen las dimensiones.
- En el modo `minSize`, la herramienta sube el archivo hasta al menos `minSizeKb`. Un archivo que ya está en el mínimo o por encima se devuelve sin cambios. Si ningún ajuste puede alcanzar el mínimo, la solicitud falla con `MIN_SIZE_UNREACHABLE`.
- El formato de salida coincide con el formato de entrada. La compresión se aplica a la codificación nativa del formato (p. ej. calidad JPEG para archivos JPEG, calidad WebP para archivos WebP).
- Si la calidad predeterminada (80) es aceptable, puedes omitir por completo el parámetro `quality`.

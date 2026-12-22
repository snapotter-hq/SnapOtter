---
description: "Ajusta un vídeo a una relación de aspecto social con barras de color sólido, un relleno difuminado o un recorte."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 7546ca138015
i18n_hash_version: 2
---

# Relleno de aspecto {#aspect-pad}

Ajusta un vídeo a una relación de aspecto objetivo. La herramienta puede añadir barras de color sólido, rellenar el espacio extra con una copia difuminada del vídeo o recortar el fotograma a la forma objetivo.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Acepta datos de formulario multipart con un archivo de vídeo y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | Relación de aspecto objetivo: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` o `custom` |
| ratioW | integer | No | `1` | Ancho de la relación personalizada (1-100), se usa cuando `target` es `custom` |
| ratioH | integer | No | `1` | Alto de la relación personalizada (1-100), se usa cuando `target` es `custom` |
| fill | string | No | `"pad"` | Cómo alcanzar la relación objetivo: `pad`, `blur` o `crop` |
| color | string | No | `"#000000"` | Color hexadecimal para las barras cuando `fill` es `pad` (p. ej. `"#000000"` para negro) |
| blur | number | No | `20` | Sigma del desenfoque gaussiano del fondo cuando `fill` es `blur` (2-50) |

## Ajustes predefinidos y modos de relleno {#presets-and-fill-modes}

Cuatro ajustes predefinidos cubren los formatos sociales habituales. La salida conserva la resolución de origen, así que el lienzo crece (o se recorta) alrededor del vídeo en lugar de renderizarse a un tamaño de píxeles fijo.

| Ajuste | Uso habitual |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Historias |
| `4:5` | Publicaciones del feed de Instagram |
| `1:1` | Publicaciones cuadradas del feed |
| `16:9` | YouTube y otros vídeos horizontales |

Para cualquier otra forma, establece `target` en `custom` y pasa `ratioW` y `ratioH` como enteros de 1 a 100. Por ejemplo, `ratioW: 21` y `ratioH: 9` dan un fotograma ultrapanorámico de 21:9.

El ajuste `fill` decide qué ocurre con el espacio entre el vídeo y la relación objetivo:

| Modo | Resultado |
|------|--------|
| `pad` | Mantiene el fotograma en su tamaño nativo y añade barras de color sólido en `color` a su alrededor. |
| `blur` | Mantiene el fotograma en su tamaño nativo sobre una copia difuminada y escalada del vídeo. `blur` establece la intensidad del desenfoque, de 2 a 50. |
| `crop` | Escala el vídeo para cubrir la forma objetivo y recorta el excedente. El lienzo es la mayor relación objetivo que cabe dentro del origen, así que el recorte nunca amplía el vídeo. |

Por ejemplo, para recortar un clip horizontal para una publicación del feed de Instagram:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notas {#notes}

- Si el origen ya coincide con la relación objetivo, no hay barras que añadir y la salida conserva las dimensiones del origen.
- Usa `9:16` para formatos verticales/de retrato de redes sociales (TikTok, Reels, Shorts) y `4:5` para publicaciones del feed de Instagram, que muestran más espacio vertical que 1:1 sin la altura de un Reel completo.
- La pista de audio se copia sin recodificar y la salida conserva el contenedor de entrada.
- Para un relleno difuminado en lugar de color sólido, establece `fill` en `blur`.

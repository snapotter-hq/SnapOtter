---
description: "Añade bordes, relleno, esquinas redondeadas y sombras paralelas a las imágenes en un orden predecible y controlable."
i18n_source_hash: 31062a6764c3
i18n_provenance: human
i18n_output_hash: 9f5b31d9bddc
i18n_hash_version: 2
---

# Borde y marco {#border-frame}

Añade bordes, relleno, esquinas redondeadas y sombras paralelas a las imágenes. La herramienta aplica los efectos en orden: relleno, borde, radio de esquina y luego sombra.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/border`

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| borderWidth | number | No | 10 | Grosor del borde en píxeles (0 a 16383). La salida también está limitada por el límite de píxeles de salida. |
| borderColor | string | No | `"#000000"` | Color del borde en hex (por ejemplo, `#FF0000`) |
| padding | number | No | 0 | Relleno interior entre la imagen y el borde en píxeles (0 a 200) |
| paddingColor | string | No | `"#FFFFFF"` | Color de relleno del padding en hex |
| cornerRadius | number | No | 0 | Radio de las esquinas en píxeles (0 a 2000) |
| shadow | boolean | No | `false` | Si se debe añadir una sombra paralela |
| shadowBlur | number | No | 15 | Radio de desenfoque de la sombra (1 a 200) |
| shadowOffsetX | number | No | 0 | Desplazamiento horizontal de la sombra (-50 a 50) |
| shadowOffsetY | number | No | 5 | Desplazamiento vertical de la sombra (-50 a 50) |
| shadowColor | string | No | `"#000000"` | Color de la sombra en hex |
| shadowOpacity | number | No | 40 | Porcentaje de opacidad de la sombra (0 a 100) |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/border \
  -F "file=@photo.jpg" \
  -F 'settings={"borderWidth":20,"borderColor":"#333333","cornerRadius":16,"shadow":true,"shadowBlur":25,"shadowOpacity":50}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.png",
  "originalSize": 456789,
  "processedSize": 523456
}
```

## Notas {#notes}

- Usa la fábrica estándar `createToolRoute`. Acepta un único archivo de imagen mediante subida multipart.
- Admite los formatos de entrada HEIC, RAW, PSD y SVG (se decodifican automáticamente).
- Orden de procesamiento: primero se añade el relleno, luego el borde lo envuelve, después se aplica el radio de esquina y por último se compone la sombra.
- Cuando `cornerRadius` o `shadow` están habilitados en un formato sin canal alfa completo, las imágenes fijas se convierten a PNG y las entradas animadas se convierten a WebP animado para preservar tanto el canal alfa de 8 bits como los fotogramas de la animación. Los formatos que ya admiten alfa (PNG, WebP, AVIF y TIFF multipágina) mantienen su formato original.
- La sombra tiene en cuenta la forma: sigue las esquinas redondeadas en lugar de crear una sombra rectangular.
- Ajustar `borderWidth` a 0 y usar solo `cornerRadius` + `shadow` crea un efecto de sombra redondeada sin marco.

---
description: "Añade superposiciones de texto con estilo, con sombras paralelas y cajas de fondo."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: f76bb6723c6f
i18n_hash_version: 2
---

# Superposición de texto {#text-overlay}

Añade texto con estilo a las imágenes con una sombra paralela y una caja de fondo semitransparente opcionales. Adecuado para títulos, subtítulos o anotaciones en las fotos.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Acepta datos de formulario multipart con un archivo de imagen y un campo `settings` en JSON.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| text | string | Sí | - | Texto a superponer. No hay un límite de longitud fijo; el tamaño del contenido de la configuración es el límite. |
| fontSize | number | No | `48` | Tamaño de fuente en píxeles (8 a 200) |
| color | string | No | `"#FFFFFF"` | Color del texto en formato hexadecimal (`#RRGGBB`) |
| position | string | No | `"bottom"` | Ubicación: `top`, `center`, `bottom` o `custom` para colocar el texto en `x` e `y` |
| x | number | No | `50` | Centro horizontal del bloque de texto como porcentaje del ancho de la imagen (0 a 100). Solo se usa cuando `position` es `custom` |
| y | number | No | `50` | Centro vertical del bloque de texto como porcentaje del alto de la imagen (0 a 100). Solo se usa cuando `position` es `custom` |
| wrap | boolean | No | `true` | Divide el texto largo en varias líneas |
| maxWidth | number | No | `90` | Ancho máximo de una línea dividida, como porcentaje del ancho de la imagen (10 a 100) |
| backgroundBox | boolean | No | `false` | Muestra un rectángulo de fondo semitransparente detrás del texto |
| backgroundColor | string | No | `"#000000"` | Color de la caja de fondo en formato hexadecimal (`#RRGGBB`) |
| shadow | boolean | No | `true` | Aplica una sombra paralela detrás del texto |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Colocado en una posición personalizada y ajustado a la mitad del ancho de la imagen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Con una caja de fondo:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notas {#notes}

- Con `top`, `center` o `bottom`, el texto se centra horizontalmente. `top` y `bottom` mantienen un margen igual al tamaño de fuente respecto al borde.
- Con `custom`, el bloque se centra en `x` e `y` y se mantiene dentro de la imagen cuando cabe.
- Las líneas divididas se centran. Una sola palabra más ancha que `maxWidth` se corta entre caracteres.
- La sombra paralela usa un desplazamiento de 2 px con un desenfoque de 3 px al 70 % de opacidad negra.
- La caja de fondo abarca todo el ancho de la imagen con un 70 % de opacidad y cubre el bloque de texto más un relleno de 0,4 veces el tamaño de fuente por encima y por debajo.
- El texto se renderiza con la fuente sans-serif predeterminada del servidor.
- Las entradas GIF y WebP animadas reciben el texto en cada fotograma.
- El texto que se renderizaría con más de 32767 píxeles por lado se rechaza con un 400. Usa un tamaño de fuente menor o un texto más corto.
- El formato de salida coincide con el formato de entrada. Las entradas HEIC, RAW, PSD y SVG se decodifican automáticamente antes del procesamiento.

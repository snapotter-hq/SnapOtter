---
description: "Redimensiona imágenes por píxeles, porcentaje, tamaño físico con un DPI elegido o con modos de ajuste."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: a934ae10d8f1
i18n_hash_version: 2
---

# Redimensionar imagen {#resize}

Redimensiona imágenes especificando dimensiones exactas en píxeles, un tamaño físico en centímetros, milímetros o pulgadas con un DPI elegido, un factor de escala en porcentaje o un modo de ajuste que controla cómo se adapta la imagen a las dimensiones de destino.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| width | number | No | - | Ancho de destino en píxeles cuando `unit` es `px` (máximo 16383), o un tamaño físico en la unidad elegida |
| height | number | No | - | Alto de destino en píxeles cuando `unit` es `px` (máximo 16383), o un tamaño físico en la unidad elegida |
| unit | string | No | `"px"` | Unidad para `width` y `height`: `px`, `cm`, `mm` o `in`. Las unidades físicas se convierten a píxeles con `dpi` y no se pueden combinar con `percentage` ni `preset` |
| dpi | integer | No | `300` | Resolución de impresión usada para convertir las unidades físicas y escrita en la salida, de 1 a 2400 |
| fit | string | No | `"contain"` | Cómo se ajusta la imagen a las dimensiones: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | Evitar el escalado hacia arriba si la imagen es más pequeña que el destino |
| percentage | number | No | - | Escalar por porcentaje (por ejemplo, 50 para la mitad del tamaño) |
| preset | string | No | - | ID de lienzo de redes sociales de la lista de abajo. Fija el ancho y el alto, y establece `fit` en `cover` por defecto |
| background | string | No | - | Color de relleno hexadecimal de seis dígitos para `fit: "contain"` (p. ej. `"#ffffff"`). Sin él, los formatos con alfa siguen siendo transparentes y JPEG se rellena con negro |

Debe proporcionarse al menos uno de `width`, `height`, `percentage` o `preset`. Un preajuste fija el tamaño, así que no lo envíes junto con `width`, `height` ni `percentage`.

### Modos de ajuste {#fit-modes}

- **contain** - Redimensiona para ajustarse dentro de las dimensiones, conservando la relación de aspecto (puede dejar espacio vacío)
- **cover** - Redimensiona para cubrir las dimensiones, conservando la relación de aspecto (puede recortar)
- **fill** - Estira para coincidir exactamente con las dimensiones (ignora la relación de aspecto)
- **inside** - Como `contain`, pero solo reduce, nunca amplía
- **outside** - Como `cover`, pero solo reduce, nunca amplía

### Preajustes de redes sociales {#social-media-presets}

Un `preset` nombra un lienzo de plataforma y aporta su ancho y alto exactos, así que no tienes que calcular los píxeles. Un preajuste solo rellena el lienzo recortando (`fit: "cover"`). Establece `fit: "contain"` para añadir bandas en su lugar, y establece `background` para elegir el color de relleno. La API rechaza un ID de preajuste desconocido.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Tamaños físicos {#physical-sizes}

Establece `unit` en `cm`, `mm` o `in` para dar `width` y `height` como un tamaño impreso en lugar de una cuadrícula de píxeles. Cada lado se convierte a píxeles con `dpi` mediante `Math.round`, así que 3,5 cm a 300 DPI son 413 px. Da una dimensión y la otra sigue la relación de aspecto original, igual que en el modo píxeles.

El modo físico aplica el límite de 16383 píxeles por lado y el tope total de píxeles al tamaño convertido, no al número que enviaste. Escribe el DPI en la etiqueta de densidad de la salida, para que el archivo se imprima al tamaño solicitado. `dpi` es 300 por defecto y acepta números enteros de 1 a 2400.

Un tamaño físico no se puede combinar con `percentage` ni `preset`. También se rechaza para APNG animados, TIFF de varias páginas y formatos de salida que no pueden guardar una etiqueta de densidad (WebP, GIF, AVIF, JXL). Convierte el archivo a PNG, JPEG o TIFF primero, o redimensiona por píxeles.

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Redimensionar por porcentaje:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Redimensionar a un tamaño impreso:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notas {#notes}

- La dimensión máxima es de 16383 píxeles en cualquiera de los ejes (límite de Sharp/libvips).
- El formato de salida coincide con el formato de entrada. Las entradas HEIC, RAW, PSD y SVG se decodifican automáticamente antes del procesamiento.
- La orientación EXIF se aplica automáticamente antes de redimensionar.
- El indicador `withoutEnlargement` es útil para el procesamiento por lotes en el que algunas imágenes ya podrían ser más pequeñas que el destino.

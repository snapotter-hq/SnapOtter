---
description: "Recorta fotos de producto de estudio alrededor del objeto y sube la exposición de cada imagen, usando eliminación de fondo con IA para el recorte."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 812d431e4656
i18n_hash_version: 2
---

# Acabado de foto de producto {#product-photo-finish}

Localiza el objeto en una foto de producto de estudio, lo recorta con un margen y sube la exposición de cada imagen. Está pensado para todo lo fotografiado sobre un fondo liso de estudio: el recorte sigue al objeto y no al fondo, así que los fondos con degradado, las sombras suaves y los accesorios que tocan el borde del encuadre no lo desorientan como pueden hacerlo con Auto Trim de Smart Crop.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Procesamiento:** Asíncrono (devuelve 202, consulte `/api/v1/jobs/{jobId}/progress` para el estado mediante SSE)

**Paquete de modelos:** `background-removal` (4-5 GB), necesario para cada imagen

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Por defecto | Descripción |
|-----------|------|----------|---------|-------------|
| file | file | Sí | - | Archivo de imagen (multipart) |
| margin | integer | No | `6` | Espacio que se deja alrededor del objeto, como porcentaje del tamaño del objeto, repartido entre ambos lados (0-50). Por defecto deja un 3 % en cada lado. Mismo significado que el margen en el modo de recorte de Smart Crop |
| liftStrength | number | No | `1` | Multiplicador de la subida de exposición (0-2). `0` deja la exposición como está y `1` es la regla calibrada |
| backdrop | string | No | `"keep"` | `keep` conserva el fondo original en el recorte. `color` aplana el objeto sobre `backgroundColor` |
| backgroundColor | string | No | `"#ffffff"` | Color hexadecimal de seis dígitos que se usa cuando `backdrop` es `color` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp` o `avif` |
| quality | integer | No | `95` | Calidad de salida para `jpeg`, `webp` y `avif` (1-100). PNG siempre es sin pérdida |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Respuesta {#response}

### Respuesta inicial (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Resultado final (por SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Cómo funciona {#how-it-works}

1. La eliminación de fondo da una máscara a resolución completa. El recuadro que rodea cada píxel con alfa de 40 o más es el objeto. Los píxeles más suaves, como una sombra, quedan fuera.
2. El recuadro crece en `margin` y se corta de la foto original, de modo que el margen es fondo real y no un lienzo relleno.
3. La mediana del borde y la luminancia media del centro se miden sobre una versión reducida.
4. Se aplica una subida de gamma a resolución completa: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Los objetos oscuros reciben la subida más fuerte y la porcelana clara apenas se mueve. `liftStrength` escala cuánto se aleja gamma de 1.
5. Un fondo con una mediana de borde inferior a 60 se trata como negro. Nunca se aclara. Un pequeño ajuste del punto negro, una cuarta parte del camino hacia el nivel del fondo y nunca más de 20, profundiza los negros conservando un poco de gris.
6. Con `backdrop` establecido en `color`, el objeto se aplana sobre el color elegido.

## Notas {#notes}

- Requiere el paquete de funciones **background-removal**. Devuelve `409` con el código `FEATURE_NOT_INSTALLED` si no está instalado.
- El trabajo falla con un error de entrada cuando no se encuentra ningún objeto en la imagen.
- Los archivos GIF, WebP y APNG animados y los TIFF de varias páginas se rechazan con un `400` y el código `MULTI_FRAME_UNSUPPORTED`, porque la herramienta procesa una imagen cada vez. Divide primero el archivo en imágenes separadas.
- Un PNG o TIFF de 16 bits sigue siendo de 16 bits cuando el formato de salida es PNG y `backdrop` es `keep`. Con un fondo de color, o con salida JPEG, WebP o AVIF, el resultado es de 8 bits.
- Todo salvo el margen, la fuerza de subida, el fondo y el formato de salida se deriva para cada imagen. Los valores por defecto se calibraron con un conjunto de fotos de estudio retocadas a mano, así que use `liftStrength` a su gusto.

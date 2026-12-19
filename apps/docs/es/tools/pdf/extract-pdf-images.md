---
description: "Extrae las imágenes que incrusta un PDF en su resolución original."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: f1a8dcf9f596
i18n_hash_version: 2
---

# Extraer imágenes de PDF {#extract-pdf-images}

Saca los objetos de imagen guardados dentro de un PDF como archivos de imagen independientes, en la resolución en que se incrustaron. Es distinto de [PDF a imagen](/es/tools/pdf/pdf-to-image): esa herramienta rasteriza páginas enteras con los DPI que elijas, mientras que esta devuelve las imágenes originales y deja atrás el diseño de la página.

## Punto de acceso de la API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Acepta datos de formulario multipart con un archivo PDF y un campo JSON `settings` opcional.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| pages | string | No | `"all"` | Páginas que leer: `all` o una lista como `1-3, 5, 8-10` |
| minSize | integer | No | `0` | Omite las imágenes más estrechas o bajas que estos píxeles (0-16383). 0 conserva todos los tamaños |
| format | string | No | `"original"` | `original` conserva los bytes guardados en el PDF. `png` o `jpg` recodifican cada imagen |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Notas {#notes}

- Una imagen suele ser varios objetos de imagen en el archivo, porque una máscara suave (transparencia) es un segundo objeto. Las máscaras se combinan en el canal alfa de la imagen, así que cada imagen visible sale una vez.
- Una imagen colocada en más de una página se extrae una vez. `duplicates` cuenta las repeticiones omitidas.
- `original` conserva los bytes del editor cuando sirven por sí solos. Los flujos CMYK, el color indexado, las máscaras suaves y los formatos de flujo que un visor no puede abrir se decodifican y se escriben como PNG.
- La salida es un ZIP cuando se extrae más de una imagen. Una sola imagen vuelve como ese archivo de imagen.
- Cada imagen tiene un límite de 100 megapíxeles, y una ejecución se detiene a los 1000 imágenes o 512 MB de datos de imagen.
- Esta herramienta necesita PyMuPDF en la imagen del servidor. Viene en la imagen oficial, y la API responde `503 ENGINE_UNAVAILABLE` cuando una compilación propia lo deja fuera.

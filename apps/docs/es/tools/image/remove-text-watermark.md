---
description: "Elimina marcas de agua de texto de las imágenes automáticamente, desde regiones fijas guardadas como ajuste preestablecido o detectando el texto con OCR, y rellena el hueco con inpainting de LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 208324d8fbf6
i18n_hash_version: 2
---

# Eliminar marca de agua de texto {#remove-text-watermark}

Crea la máscara de borrado por ti y la rellena con el mismo inpainting de LaMa que usa el Borrador de objetos. No hay nada que pintar a mano, así que funciona con un lote completo y a través de la API.

Hay dos formas de indicar dónde está la marca de agua, y se pueden combinar:

- **Regiones fijas.** Un rectángulo dado como fracciones de la imagen, por ejemplo la esquina inferior derecha. La misma región se adapta a cualquier tamaño de foto, así que un solo ajuste preestablecido sirve para un proveedor cuya marca de agua siempre está en el mismo lugar.
- **Detección.** El OCR encuentra el texto y solo ese texto se borra. Si hay regiones definidas, la detección se queda dentro de ellas, lo que la mantiene alejada de las etiquetas de producto situadas en otra parte del encuadre.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Procesamiento:** Asíncrono (devuelve 202, consulta `/api/v1/jobs/{jobId}/progress` para conocer el estado mediante SSE)

**Paquete de modelo:** `object-eraser-colorize` (1-2 GB), obligatorio. Los detectores `balanced` y `best` necesitan además el paquete `ocr`. El detector `fast` usa el Tesseract incluido en la imagen.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| file | file | Sí | - | Archivo de imagen (multipart) |
| regions | array | No | `[]` | Hasta 8 rectángulos `{x, y, width, height}`, cada uno como una fracción de 0 a 1 de la imagen, medida desde la esquina superior izquierda. Son necesarios salvo que `detect` esté activado |
| detect | boolean | No | `false` | `false` borra las regiones tal como se dibujaron. `true` encuentra texto con OCR y borra solo eso, dentro de las regiones si se indica alguna |
| sensitivity | integer | No | `50` | 0-100. Un valor más alto también borra el texto del que el detector está menos seguro. Se aplica al detector `fast`, que informa de una confianza por palabra |
| padding | integer | No | `20` | 0-100. Porcentaje de la altura de cada cuadro de texto que se añade por todos los lados antes de borrar, para cubrir los bordes suaves y el suavizado |
| detector | string | No | `"fast"` | `fast`, `balanced` o `best` |
| language | string | No | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` o `ar`. `fast` admite `en`, `de`, `fr`, `es`, `zh` y `ja` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp` o `avif` |
| quality | integer | No | `95` | Calidad de salida para `jpeg`, `webp` y `avif` (1-100). PNG siempre es sin pérdida |

## Ejemplo de solicitud {#example-request}

Una marca de agua fija en la esquina inferior derecha de todas las fotos:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Detección limitada a la franja inferior:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Respuesta {#response}

### Respuesta inicial (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Resultado final (mediante SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Ajustes preestablecidos y lotes {#presets-and-batches}

En la página de la herramienta, **Ajustes preestablecidos** guarda las regiones y todos los demás ajustes con un nombre. Como las regiones son fracciones de la imagen, un ajuste preestablecido creado con una foto sirve para cualquier otro tamaño. Añade varios archivos para procesarlos como un lote, o llama al endpoint una vez por archivo desde un flujo de trabajo como n8n.

## Notas {#notes}

- Requiere el paquete de funciones **object-eraser-colorize**. Devuelve `409` con el código `FEATURE_NOT_INSTALLED` si no está instalado. `balanced` y `best` devuelven `503` cuando falta el paquete de OCR.
- Cuando la detección no encuentra texto, la imagen se devuelve sin cambios con un `warning` en el resultado.
- Un cuadro detectado cuenta como dentro de una región cuando al menos la mitad de su área está dentro. Una palabra que cruza el borde de la región se conserva si la mayor parte queda dentro.
- La detección lee la imagen completa una vez y filtra por región después. Las marcas de agua muy tenues o muy estilizadas pueden pasar desapercibidas para el OCR, así que baja el umbral de sensibilidad (sube `sensitivity`) o usa regiones fijas en esos casos.
- Los archivos GIF, WebP y APNG animados y los TIFF de varias páginas se rechazan con un `400` y el código `MULTI_FRAME_UNSUPPORTED`. Divide primero el archivo en imágenes separadas.
- Usa el inpainting rápido de LaMa. El modo de difusión de alta calidad del Borrador de objetos no se ofrece aquí.

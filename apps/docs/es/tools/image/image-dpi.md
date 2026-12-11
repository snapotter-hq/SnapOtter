---
description: "Establece o comprueba la resolución de impresión (DPI) de una imagen."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 897015867428
i18n_hash_version: 2
---

# Establecer DPI de la imagen {#image-dpi}

Establece la resolución de impresión almacenada en una imagen, o remuestrea sus píxeles para que conserve el mismo tamaño físico con una resolución nueva. La respuesta también indica la densidad que tenía el archivo antes del cambio.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | Resolución de impresión en puntos por pulgada (1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly` cambia solo la etiqueta; `resample` escala los píxeles para que el tamaño de impresión sea el mismo |

### Modos {#modes}

- `metadataOnly` escribe una nueva etiqueta de densidad y no toca ningún píxel. El tamaño de impresión cambia, pero el número de píxeles no.
- `resample` escala los píxeles para mantener el tamaño físico con la nueva resolución. Si la entrada no tiene densidad, no hay un tamaño físico que conservar, así que la herramienta escribe la etiqueta sin remuestrear.

Un JPEG de 3000 x 2000 etiquetado a 72 DPI se imprime a 41.7 x 27.8 pulgadas. Remuestrearlo a 300 DPI requeriría 12,500 x 8,333 píxeles, lo que supera el límite de 67,108,864 píxeles, así que la dirección útil es hacia abajo. Remuestrear ese archivo a 36 DPI da 1,500 x 1,000 píxeles y conserva el mismo tamaño de impresión.

PNG, JPEG y TIFF almacenan una densidad. WebP, GIF, AVIF y JXL descartan el valor sin avisar, por lo que la herramienta los rechaza con `DPI_UNSUPPORTED_FORMAT`.

Un TIFF de varias páginas conserva todas las páginas en el modo `metadataOnly`. `resample` se rechaza para una pila de páginas porque la etiqueta de densidad es global, y la solicitud falla con `INVALID_SETTINGS`.

Un APNG animado se rechaza porque cambiar su densidad aplanaría la animación en un solo fotograma. Conviértelo primero a un PNG estático.

## Ejemplo de solicitud {#example-request}

Establece la etiqueta a 300 DPI sin tocar los píxeles:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` es `null` cuando la entrada no traía densidad.
- `resampled` es `true` solo cuando `mode` era `resample` y se escalaron los píxeles.

## Notas {#notes}

- `metadataOnly` es el valor predeterminado seguro: nunca cambia los píxeles y nunca vuelve a comprimir la imagen.
- El remuestreo también respeta el límite de 16,383 píxeles por lado y el tope de píxeles de salida, y falla con `RESULT_TOO_LARGE` cuando la imagen escalada superaría cualquiera de los dos.
- La densidad máxima es de 2400 DPI.
- La salida conserva el formato de entrada.

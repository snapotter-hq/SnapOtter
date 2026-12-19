---
description: "Encuentra el borde de la página en una foto, corrige la perspectiva y guarda la página como un escaneo plano."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: bb27593f6f5e
i18n_hash_version: 2
---

# Escanear documento {#document-scanner}

Convierte la foto de una página tomada con el teléfono en un escaneo plano. La herramienta encuentra el borde de la página, elimina la perspectiva y devuelve la página como un rectángulo recto. También puede definir usted mismo las cuatro esquinas de la página.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| corners | array | No | - | Cuatro esquinas de la página. Cada esquina es un objeto `{ "x": number, "y": number }` con valores de 0 a 100, como porcentajes del encuadre. Si no define `corners`, la herramienta encuentra el borde de la página |
| mode | string | No | `"color"` | Colores de salida: `color`, `grayscale` o `black-white` |
| maxDimension | integer | No | `2400` | Lado más largo del escaneo, en píxeles (400-6000). Una página más pequeña conserva su tamaño |

### Modos {#modes}

| Modo | Resultado |
|------|--------|
| `color` | Conserva los colores de la foto |
| `grayscale` | Convierte la página a tonos de gris |
| `black-white` | Convierte cada píxel en negro o blanco. La herramienta calcula el punto de corte a partir de la página, por lo que el texto sigue siendo legible sobre un fondo gris o amarillo |

## Ejemplo de solicitud {#example-request}

Encontrar el borde de la página automáticamente:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Definir usted mismo las esquinas de la página, como porcentajes del encuadre:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` y `height` son las dimensiones del escaneo, en píxeles.
- `detected` es `true` cuando la herramienta encontró el borde de la página. Es `false` cuando la herramienta no encontró un borde de página, y también cuando usted define `corners`.
- `corners` son las esquinas que usó la herramienta, en el orden superior izquierda, superior derecha, inferior derecha, inferior izquierda. Los valores son fracciones del encuadre de 0 a 1, no porcentajes. Para volver a usarlos como el ajuste `corners`, multiplique cada valor por 100.

## Notas {#notes}

- La detección automática funciona mejor cuando la página está delante de un fondo liso con un brillo diferente, por ejemplo una página blanca sobre una mesa oscura.
- Cuando la herramienta no encuentra un borde de página, usa el encuadre completo. La solicitud no falla y `detected` es `false`. Para obtener un mejor resultado, defina usted mismo `corners`.
- Puede indicar las cuatro esquinas en cualquier orden. La herramienta las ordena así: superior izquierda, superior derecha, inferior derecha, inferior izquierda.
- Las cuatro esquinas deben ser puntos diferentes y deben formar una figura convexa. Cada lado debe medir al menos el 2% del encuadre, y la figura debe cubrir al menos el 2% del encuadre. Si no es así, la solicitud falla con un error `400`.
- El tamaño de salida depende de los bordes de la página en la foto. La herramienta reduce el escaneo hasta que su lado más largo no supera `maxDimension`. La herramienta no amplía un escaneo.
- Si el escaneo tiene más píxeles que [`MAX_RESIZE_OUTPUT_PIXELS`](/es/guide/configuration#env-max-resize-output-pixels), la solicitud falla con un error `400`.
- La orientación EXIF se aplica antes de la detección, por lo que los valores de las esquinas se refieren a la foto en posición vertical.
- Las áreas transparentes se vuelven blancas. El formato de salida es el mismo que el formato de entrada.

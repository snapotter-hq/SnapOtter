---
description: "Extrae las tablas de un PDF a un libro de Excel o a archivos CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 9aeb45d05d26
i18n_hash_version: 2
---

# PDF a Excel {#pdf-to-excel}

Saca las tablas de un PDF a una hoja de cálculo. Por defecto, cada tabla detectada se convierte en su propia hoja dentro de un libro `.xlsx`, con el nombre de la página de la que procede (por ejemplo, `Page 3 Table 1`).

## Punto de API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Acepta datos de formulario multipart con un archivo PDF y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Predeterminado | Descripción |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extrae solo las tablas detectadas. `text` escribe una hoja por página con una fila por línea de texto. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` devuelve un libro con una hoja por tabla o página. `csv` devuelve un único `.csv` cuando hay una hoja, y un `.zip` con un archivo por hoja en caso contrario. |
| `pages` | string | todas las páginas | Páginas que se van a leer, con la misma sintaxis que las demás herramientas de páginas: `1-3, 5, 8-10`. `z` es la última página. |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Notas {#notes}

- Formato de entrada aceptado: `.pdf`.
- Es una herramienta de larga duración: un solo archivo devuelve `202` con un `jobId`, y el progreso se transmite desde `/api/v1/jobs/{jobId}/progress`.
- La detección de tablas lee las líneas que el PDF dibuja alrededor de las celdas. Una tabla separada solo por espacios puede volver con celdas unidas o divididas, o no aparecer; el modo `text` es la alternativa honesta para esas páginas. El OCR no forma parte de esta herramienta, así que una página escaneada tiene que pasar antes por [PDF OCR](./ocr-pdf).
- Las celdas se escriben como texto, así que los ceros iniciales y los números de cuenta largos se conservan. Excel puede ofrecer convertir las celdas que parecen numéricas después de abrir el archivo.
- Con la salida `csv`, una celda que empieza por `=`, `+`, `-` o `@` se escribe con un apóstrofo delante, para que Excel y LibreOffice la muestren como texto en lugar de ejecutarla como fórmula. Los números simples como `-3` se dejan tal cual. La salida `xlsx` ya guarda todas las celdas como texto.
- Solo las páginas con capa de texto y tablas detectadas se convierten en hojas. Cuando todas las páginas son escaneos, la solicitud falla con un 422 `NO_TEXT_LAYER` que ofrece OCR; cuando las páginas tienen texto pero no tablas con líneas, falla con un 422 que nombra el modo `text`. Las páginas omitidas en un documento mixto se cuentan en el campo `scannedPages`.
- Los campos `sheets`, `tables` y `pages` de la respuesta indican cuánto se extrajo.

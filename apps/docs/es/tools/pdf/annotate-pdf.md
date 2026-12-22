---
description: "Añade cuadros de texto, rectángulos y líneas en cualquier lugar de un PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 30381af12e86
i18n_hash_version: 2
---

# Anotar PDF {#annotate-pdf}

Añade texto nuevo, rectángulos y líneas a las páginas de un PDF. En la aplicación, haz clic en **Añadir texto y formas**, elige una herramienta y arrastra sobre la página. Selecciona un elemento para cambiar su texto, fuente, tamaño, color, relleno o grosor de línea.

Esta herramienta solo añade contenido nuevo. No se admite editar el texto que ya está en el PDF. Para eliminar texto existente, usa [Redactar PDF](/es/tools/pdf/redact-pdf).

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Acepta datos de formulario multipart con un archivo PDF y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| items | object[] | Sí | - | De 1 a 200 elementos a dibujar. Cada uno tiene un `kind` con valor `text`, `rect` o `line`, además de los campos de ubicación que se indican abajo |

Cada elemento incluye una ubicación, con las mismas fracciones de página que [Firmar PDF](/es/tools/pdf/sign-pdf):

| Campo | Tipo | Descripción |
|-------|------|-------------|
| page | integer | Índice de página del PDF basado en cero |
| x, y | number | Esquina superior izquierda como fracciones de la página tal como se muestra (con la rotación de página y el cuadro de recorte aplicados) |
| w, h | number | Ancho y alto como fracciones de la página |

Elementos de texto (`kind: "text"`):

| Campo | Tipo | Predeterminado | Descripción |
|-------|------|---------|-------------|
| text | string | - | Hasta 2000 caracteres. Solo letras latinas, dígitos y signos de puntuación comunes |
| fontSize | number | `12` | Tamaño en puntos, 4-144. El texto que se desbordaría de su cuadro se reduce hasta que cabe |
| font | string | `"helv"` | `helv` (sans-serif), `tiro` (serif) o `cour` (monoespaciada) |
| bold | boolean | `false` | Usar la variante en negrita |
| color | string | `"#000000"` | Color hexadecimal |

Elementos de rectángulo (`kind: "rect"`): `color` (contorno, predeterminado `#000000`), `fill` (color hexadecimal o `null`, predeterminado `null`) y `strokeWidth` (puntos, 0-24, predeterminado `2`).

Elementos de línea (`kind: "line"`): `color`, `strokeWidth` (puntos, 0,25-24, predeterminado `2`) y `flip`. Una línea va desde la esquina superior izquierda de su cuadro hasta la inferior derecha; `flip: true` la hace ir desde la inferior izquierda hasta la superior derecha.

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notas {#notes}

- Formato de entrada aceptado: `.pdf`.
- Esta es una herramienta rápida (síncrona) que devuelve el resultado directamente.
- Los elementos se escriben en el contenido de la página, por lo que no se pueden editar después en un visor de PDF.
- El texto usa las fuentes estándar de PDF, así que nada depende de las fuentes instaladas en el servidor. Los caracteres fuera del rango latino se rechazan con un 400.
- Se admiten páginas rotadas y páginas con un cuadro de recorte desplazado: las ubicaciones son fracciones de la página tal como la muestra un visor.

---
description: "Edite un PDF en el navegador o mediante la API: cambie texto, anote, rellene formularios, firme, censure y reordene páginas."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 5dcc05737718
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Un editor de PDF completo. En la aplicación web se abre en `/pdf-editor` y abarca la edición del texto existente, añadir texto e imágenes, anotaciones y comentarios, rellenar y crear formularios, firmas visuales y con certificado, censura, gestión de páginas, marcadores, metadatos, encabezados, pies de página, numeración Bates, marcas de agua, opciones de exportación y comparar dos PDF. Consulte la [guía de PDF Editor](/es/guide/pdf-editor) para ver cada función, los atajos de teclado y los límites.

Cada guardado se genera en el servidor a partir de un documento de edición, así que el PDF descargado nunca proviene del navegador.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Acepta datos de formulario multipart. Es una ruta personalizada: las ediciones van en un campo JSON `ops` en lugar del campo estándar `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|-------------|----------------|-------------|
| ops | cadena JSON o parte de archivo | Sí | - | El documento de edición (versión 1). Envíelo como parte de archivo cuando supere 1 MB |
| sessionId | string | Uno de `sessionId` o `file` | - | Una sesión del editor creada con `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | Uno de `sessionId` o `file` | - | Un PDF para una edición puntual, sin sesión. Las ediciones que necesitan imágenes, PDF o certificados añadidos requieren una sesión |
| password | string | No | - | Contraseña de apertura de un `file` cifrado |
| clientJobId | string | No | - | ID opcional para el seguimiento del progreso mediante SSE |
| fileId | string | No | - | ID opcional de la biblioteca de archivos donde guardar el resultado editado |
| saveMode | string | No | - | `new` o `overwrite`, usado con `fileId` |

Las rutas de sesión, el esquema completo del documento de edición y un ejemplo están en la [referencia de la API REST](/es/api/rest#pdf-editor).

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Un guardado que no puede terminar dentro de la ventana de espera síncrona devuelve `202` con un `jobId` y `progressUrl`. Conéctese a `/api/v1/jobs/<jobId>/progress` y lea los mismos campos del resultado de finalización.

## Notas {#notes}

- Formato de entrada aceptado: `.pdf`.
- `warnings` enumera lo que el guardado no pudo hacer con exactitud, como una sustitución de fuente o una firma digital existente que las ediciones invalidan. Cada una tiene un `code`, el `objectId` al que se refiere y un mensaje.
- Los límites (páginas, objetos, tamaño del documento de edición, archivos añadidos, sesiones abiertas) provienen de las variables `PDF_EDITOR_*` de [Configuración](/es/guide/configuration#processing-limits).

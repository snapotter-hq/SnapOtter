---
description: "Convierte un documento Word en Markdown y conserva las imágenes en una carpeta media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 9ad07aa6ead9
i18n_hash_version: 2
---

# Word a Markdown {#word-to-markdown}

Convierte un documento Word (DOCX) en Markdown que puedas guardar en una wiki, un sitio de documentación o un repositorio Git.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Acepta datos de formulario multipart con un archivo `.docx`.

## Parámetros {#parameters}

Esta herramienta no tiene parámetros configurables. Sube un documento Word y obtén Markdown.

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Qué recibes {#what-you-get-back}

Un documento sin imágenes vuelve como un único archivo `.md`. Un documento con imágenes vuelve como un `.zip` que contiene `<name>.md` y una carpeta `media/`. Los enlaces a las imágenes en el Markdown son relativos, así que mantén la carpeta junto al archivo.

Los títulos, las listas, la negrita, la cursiva, los enlaces, los bloques de código y las tablas se convierten en Markdown. La conversión se ejecuta en el servidor con Pandoc.

## Notas {#notes}

- Formato de entrada aceptado: `.docx`.
- Un DOCX dañado o ilegible se rechaza con `400` y el código `DOCUMENT_UNREADABLE` en lugar de devolver un archivo vacío.
- Para el viaje de vuelta, [Markdown a Word](./markdown-to-docx) lee archivos `.md`.
- [PDF a Markdown](../pdf/pdf-to-markdown) hace lo mismo con los PDF.

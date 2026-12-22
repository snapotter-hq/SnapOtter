---
description: "Combina varios archivos de texto, Markdown o correo en uno, en el orden que elijas."
i18n_source_hash: 8d6dfe233283
i18n_provenance: machine
i18n_output_hash: 4b524673a39d
i18n_hash_version: 2
---

# Unir archivos de texto {#merge-text}

Combina varios archivos de texto, Markdown o correo en un solo archivo. Los archivos se unen en el orden en que se suben, así que reordénalos en la lista antes de ejecutar si el orden importa.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/files/merge-text`

Acepta datos de formulario multipart con dos o más archivos de texto y una cadena JSON `settings` opcional.

## Parámetros {#parameters}

| Parámetro | Tipo | Predeterminado | Descripción |
|-----------|------|---------|-------------|
| `separator` | string | `"blank-line"` | Lo que va entre los archivos: `"blank-line"`, `"rule"` (una línea `---`) o `"filename-heading"` (el nombre de cada archivo como encabezado) |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/merge-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@chapter-1.md" \
  -F "file=@chapter-2.md" \
  -F 'settings={"separator":"filename-heading"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/merged.md",
  "originalSize": 8200,
  "processedSize": 8240
}
```

## Notas {#notes}

- Acepta archivos `.txt`, `.md`, `.markdown`, `.csv`, `.log` y `.eml`, entre 2 y 50 por solicitud.
- Cada archivo de texto debe ser texto UTF-8. Un archivo binario o que no sea UTF-8 se rechaza y su nombre aparece en el error.
- Cada archivo `.eml` se aplana antes de unirlo: un bloque corto de `From`, `To`, `Date` y `Subject` solo con las cabeceras que trae el mensaje, una línea `Attachments` con los nombres de los adjuntos cuando los haya y, después, el cuerpo del mensaje. El contenido de los adjuntos no se incluye.
- La parte `text/plain` del correo tiene prioridad; un mensaje solo con HTML se convierte en texto legible. Un `.eml` que no se puede analizar se rechaza y su nombre aparece en el error.
- Cuando todas las entradas tienen la misma extensión, la salida la conserva (`merged.md`, `merged.log`). Las entradas mixtas, y cualquier carga que incluya un `.eml`, producen `merged.txt`.
- Con `filename-heading`, la salida Markdown usa encabezados `# name.md`; la salida de texto plano usa líneas marcadoras `==> name.txt <==`.
- Se recortan las líneas en blanco al final de cada archivo para que el separador quede limpio entre documentos. Se elimina una marca de orden de bytes inicial.
- Los archivos CSV se unen como texto plano. Usa [Combinar CSV](./merge-csvs) para combinar tablas con una única fila de encabezado.

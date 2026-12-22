---
description: "Quita la protección de hoja y libro de archivos de Office, o descifra un archivo con una contraseña conocida."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 735e1c604891
i18n_hash_version: 2
---

# Desbloquear archivo de Office {#unlock-office}

Quita la protección de hoja y libro de un archivo de Excel, o descifra un archivo .xlsx, .docx o .pptx cuando conozcas su contraseña.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Acepta datos de formulario multipart con un archivo de Office y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| password | string | No | - | Contraseña para descifrar un archivo cifrado (1-256 caracteres) |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notas {#notes}

- La protección de hoja y libro no es cifrado. Deja la contraseña vacía para quitarla sin contraseña.
- Para un archivo cifrado con contraseña de apertura, indica esa contraseña en el campo de ajustes.
- Solo se eliminan los elementos de protección. Los valores, fórmulas, estilos y relaciones se mantienen.
- Una contraseña incorrecta devuelve un error 400 y ningún archivo de salida.
- Los archivos .xls, .doc y .ppt antiguos usan otro formato binario y no son compatibles.

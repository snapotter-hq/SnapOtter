---
description: "Rellena los campos de formulario de un PDF y aplana el resultado."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: b4f7a80d1163
i18n_hash_version: 2
---

# Rellenar formulario PDF {#fill-pdf-form}

Escribe valores en los campos AcroForm de un PDF y, de forma predeterminada, los incorpora a la página para que la descarga ya no sea un formulario editable.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Acepta datos de formulario multipart con un archivo PDF y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| fields | object | No | `{}` | Nombre de campo y valor. Las claves son los nombres de campo AcroForm del formulario, de hasta 500 caracteres cada una, y el mapa contiene como máximo 200 entradas. |
| flatten | boolean | No | `true` | Incorpora los widgets rellenados al contenido de la página. Establécelo en `false` para mantener el formulario editable. |

### Tipos de campo {#field-values}

| Tipo de campo | Valor |
|------------|-------|
| Texto y texto multilínea | cadena, de hasta 20.000 caracteres |
| Casilla de verificación | booleano (`true` la marca) |
| Grupo de botones de opción | cadena que nombra la opción elegida, como `"Yes"` |
| Cuadro combinado | cadena que nombra la opción elegida |
| Cuadro de lista | cadena, o una matriz de cadenas para una lista de selección múltiple (hasta 100 valores, cada uno de hasta 2.000 caracteres) |

Los nombres provienen del propio PDF. Un nombre compartido por varios widgets afecta al grupo entero: un grupo de botones de opción toma la opción cuyo estado activo nombres, y un campo repetido en varias páginas se rellena en todas ellas. Un campo que el documento marca como de solo lectura se deja intacto y se enumera en `readOnly`. Un nombre solicitado para el que el documento no tiene ningún widget se enumera en `unmatched`. Los campos de firma no se pueden rellenar, por lo que un nombre de firma solicitado se ignora y se informa como no coincidente.

La aplicación web lee los mismos nombres cuando subes un PDF: muestra todos los campos, deja desactivados los de solo lectura, omite las firmas y envía los valores editables como `fields`.

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notas {#notes}

- Formato de entrada aceptado: `.pdf`.
- Esta es una herramienta rápida (síncrona) que devuelve el resultado directamente.
- `flatten` se establece en `true` de forma predeterminada. Los valores incorporados siguen visibles como texto estático y la salida no tiene campos interactivos. Con `flatten: false`, los valores siguen siendo editables en un visor de PDF.
- `filled` cuenta los nombres de campo que estableció la solicitud. `unmatched` y `readOnly` enumeran los nombres solicitados que no se escribieron.
- Los formularios XFA son un formato distinto y no se pueden rellenar aquí; la solicitud falla con `XFA_FORM_UNSUPPORTED`.
- Un PDF sin campos rellenables, incluido un escaneo sin capa de texto, falla con `NO_FORM_FIELDS`.
- Rellenar requiere PyMuPDF. Cuando no está instalado, la solicitud falla con `ENGINE_UNAVAILABLE` (503).

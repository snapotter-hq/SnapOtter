---
description: "Elimina de forma permanente texto, o cualquier área que dibujes, de un PDF (redacción verdadera verificada)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 196f63c61c2e
i18n_hash_version: 2
---

# Redactar PDF {#redact-pdf}

Elimina de forma permanente el texto especificado, o cualquier región de una página que marques, de un PDF mediante redacción verdadera verificada. El contenido redactado se elimina por completo del archivo, no solo se cubre con un recuadro negro.

En la aplicación, haz clic en **Draw areas** para abrir las páginas y arrastra recuadros sobre todo lo que deba desaparecer: texto, imágenes, contenido escaneado, firmas. Arrastra un recuadro para moverlo, o su esquina para cambiar el tamaño. Las áreas marcadas se aplican a un archivo a la vez.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Acepta datos de formulario multipart con un archivo PDF y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| terms | string[] | Uno de `terms` o `areas` | `[]` | Cadenas de texto a redactar (hasta 50 términos, cada uno de hasta 200 caracteres) |
| areas | object[] | Uno de `terms` o `areas` | `[]` | Regiones a redactar, hasta 200. Cada una es `{page, x, y, w, h}`: `page` empieza en 0, y `x`, `y`, `w`, `h` son fracciones de la página tal como se muestra (origen arriba a la izquierda, con la rotación de página y el cuadro de recorte aplicados) |
| fill | string | No | `"black"` | Color del recuadro que queda: `black` o `white` |
| caseSensitive | boolean | No | `false` | Si la coincidencia distingue entre mayúsculas y minúsculas |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Tapa una región por su posición (aquí, un recuadro cerca de la parte superior de la página 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notas {#notes}

- Formato de entrada aceptado: `.pdf`.
- Esta es una herramienta rápida (síncrona) que devuelve el resultado directamente.
- Esto realiza una redacción verdadera: el texto coincidente se elimina del flujo de contenido del PDF, no solo se oculta visualmente.
- El campo `found` de la respuesta indica cuántas apariciones de términos se redactaron; `areas` indica cuántas regiones se aplicaron.
- Se elimina el contenido de texto e imagen bajo una región: el texto del área se borra de la página y los píxeles de imagen de esa zona se vacían. El resultado se vuelve a abrir y se comprueba, y la solicitud falla si aún se puede extraer algún texto de una región.
- Puedes redactar hasta 50 términos y 200 áreas en una sola solicitud. Una solicitud necesita al menos uno de los dos.

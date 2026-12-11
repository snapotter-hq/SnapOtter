---
description: "Rota imágenes en cualquier ángulo y voltéalas horizontal o verticalmente."
i18n_source_hash: acd7099eef06
i18n_provenance: human
i18n_output_hash: 24bbf0b902a8
i18n_hash_version: 2
---

# Rotar y voltear imagen {#rotate-flip}

Rota imágenes en un ángulo arbitrario o voltéalas horizontal o verticalmente. Las operaciones de rotación y volteo se pueden combinar en una sola solicitud.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/rotate`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| angle | number | No | `0` | Ángulo de rotación en grados (en sentido horario). Acepta cualquier valor numérico. |
| horizontal | boolean | No | `false` | Voltear la imagen horizontalmente (espejo) |
| vertical | boolean | No | `false` | Voltear la imagen verticalmente |
| transparent | boolean | No | `false` | Rellenar con transparencia las esquinas que añade una rotación de un ángulo que no es múltiplo de 90 grados. Solo las salidas PNG, WebP, AVIF, TIFF y JXL pueden llevar canal alfa; JPEG y GIF siguen siendo negras opacas. Un color de fondo explícito sigue teniendo prioridad. |

## Ejemplo de solicitud {#example-request}

Rotar 90 grados en sentido horario:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

Voltear horizontalmente:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

Rotar y voltear a la vez:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Notas {#notes}

- Primero se aplica la rotación y luego las operaciones de volteo.
- Las rotaciones que no son de 90 grados (por ejemplo, 45 grados) ampliarán el lienzo para ajustarse a la imagen rotada. Las esquinas expuestas son transparentes cuando `transparent` es true y el formato de salida admite alfa (PNG, WebP, AVIF, TIFF, JXL); JPEG y GIF conservan las esquinas negras opacas.
- Valores comunes: 90, 180, 270 para rotaciones de cuarto de vuelta.
- La orientación EXIF se aplica automáticamente antes del procesamiento, por lo que la rotación es relativa a la orientación visual.

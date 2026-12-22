---
description: "Rota o voltea un vídeo."
i18n_source_hash: cf9620ca62c7
i18n_provenance: human
i18n_output_hash: 3cfde0f904f6
---

# Rotar vídeo {#rotate-video}

Rota un vídeo 90, 180 o 270 grados, o voltéalo horizontal o verticalmente.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/rotate-video`

Acepta datos de formulario multipart con un archivo de vídeo y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| transform | string | Sí | - | Transformación a aplicar: `cw90`, `ccw90`, `180`, `hflip`, `vflip` |

### Valores de transformación {#transform-values}

- **cw90** - Rotar 90 grados en sentido horario
- **ccw90** - Rotar 90 grados en sentido antihorario
- **180** - Rotar 180 grados
- **hflip** - Voltear horizontalmente (espejo)
- **vflip** - Voltear verticalmente

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/rotate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"transform": "cw90"}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12400000
}
```

## Notas {#notes}

- Las rotaciones de 90 o 270 grados intercambian el ancho y el alto del vídeo.
- Las operaciones de volteo (hflip, vflip) no cambian las dimensiones del vídeo.

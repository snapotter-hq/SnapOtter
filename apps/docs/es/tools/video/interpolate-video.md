---
description: "Aumenta la tasa de fotogramas de un vídeo generando fotogramas intermedios nuevos."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: a1823efa4267
i18n_hash_version: 2
---

# Interpolar vídeo {#interpolate-video}

Aumenta la tasa de fotogramas de un vídeo generando fotogramas intermedios con estimación de movimiento. Un clip de 30 fps pasa a 60 fps reales en vez de duplicar cada fotograma. Consume mucha CPU y es mucho más lento que [Cambiar FPS](/es/tools/video/change-fps).

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Acepta datos multipart con un archivo de vídeo y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` fija una tasa objetivo absoluta. `multiplier` multiplica la tasa de origen |
| fps | number | No | `60` | Tasa de fotogramas objetivo (1-240), se usa cuando `mode` es `fps` |
| multiplier | number | No | `2` | Multiplicador de la tasa de origen, `2` o `4`, se usa cuando `mode` es `multiplier` |
| quality | string | No | `standard` | `standard` o `high`. `high` amplía la búsqueda de movimiento y cuesta bastante más CPU |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notas {#notes}

- La salida conserva el contenedor y el audio del origen. La pista de audio se copia, así que su duración y sincronía no cambian.
- La estimación de movimiento sufre en oclusiones y cortes bruscos, lo que puede emborronar los bordes. La calidad `high` busca más pero no lo elimina.
- Un multiplicador necesita una tasa de origen legible. Un archivo sin tasa o con tasa `0/0` responde 400 y pide una tasa objetivo.
- Esta herramienta se ejecuta como tarea larga. Un clip 1080p de diez minutos a 2x puede tardar muchos minutos.

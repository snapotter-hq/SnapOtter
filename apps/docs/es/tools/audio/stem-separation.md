---
description: "Divide una canción en voces, batería, bajo y otros stems con Demucs, como archivos separados en un ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: c64845c0ddaa
i18n_hash_version: 2
---

# Separación de stems {#stem-separation}

Divide una canción en stems que puedes remezclar, samplear o cantar encima. El modo de dos stems te da las voces y todo lo demás (un acapella y un instrumental). El modo de cuatro stems te da batería, bajo, otros y voces. La separación se ejecuta en tu servidor con Demucs, así que la pista nunca sale de tu red.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Acepta datos de formulario multipart con un archivo de audio y una cadena JSON opcional `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` devuelve `vocals` y `accompaniment`. `four-stem` devuelve `drums`, `bass`, `other` y `vocals`. |
| model | string | No | `"htdemucs"` | `htdemucs` es el modelo estándar. `htdemucs_ft` ejecuta cuatro modelos ajustados, tarda unas cuatro veces más y separa algo mejor. |
| outputFormat | string | No | `"mp3"` | Formato de cada stem: `mp3` (320 kbps), `wav` (16 bits) o `flac` (16 bits). |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Ejemplo de respuesta {#example-response}

Esta es una herramienta asíncrona. La API devuelve `202 Accepted` de inmediato:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Sigue el progreso mediante SSE en `GET /api/v1/jobs/{jobId}/progress`. Cuando el trabajo termina, el flujo SSE entrega el resultado final con un `downloadUrl`. La descarga es un ZIP llamado `<file>_stems.zip` con un archivo por stem, como `song_vocals.wav` y `song_drums.wav`. El resultado del trabajo lista los nombres de los stems en `resultPayload.stems`.

## Notas {#notes}

- Requiere que el paquete de funciones **stem-separation** esté instalado. Si el paquete no está disponible, devuelve `409` con el código `FEATURE_NOT_INSTALLED`, el `feature` que falta, `featureName` y `estimatedSize`. El paquete pesa unos 2-3 GB e incluye los pesos de ambos modelos, así que no se descarga nada al hacer la solicitud.
- La separación es lenta en una CPU: espera varias veces la duración de la canción, y unas cuatro veces más con `htdemucs_ft`. Una GPU NVIDIA la acelera mucho.
- Funciona cualquier entrada que el servidor pueda decodificar. La separación en sí se ejecuta a 44,1 kHz en estéreo, así que una fuente mono produce dos canales idénticos por stem. Después, cada stem se remuestrea a la frecuencia de muestreo de la fuente (los stems MP3 llegan como máximo a 48 kHz).
- Las pistas más largas que `STEM_MAX_DURATION_S` (20 minutos por defecto) reciben un `400`, porque el modelo mantiene la pista completa en memoria varias veces. Súbelo, o ponlo en 0 para quitar el límite, solo si el contenedor tiene la memoria necesaria.
- Un stem puede conservar rastros leves de otros instrumentos. Así funciona el modelo, no es un fallo del archivo.
- La separación de stems siempre se ejecuta en el sidecar de IA local y no se delega a un worker de IA remoto.

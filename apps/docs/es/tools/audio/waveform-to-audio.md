---
description: "Reconstruye una envolvente de audio a partir de una imagen de forma de onda."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: f5a9555a6532
i18n_hash_version: 2
---

# Forma de onda a audio {#waveform-to-audio}

Convierte una imagen de forma de onda en sonido. El resultado sigue la envolvente de amplitud de la imagen, no la grabación original. Una imagen de forma de onda conserva el volumen en el tiempo y pierde la fase y el contenido de frecuencia del original, así que esta herramienta escribe un tono o ruido nuevo modelado por esa envolvente.

## Punto de acceso de la API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| duration | number | No | `5` | Longitud de salida en segundos (0.5 a 120) |
| carrier | string | No | `"tone"` | `tone` o `noise`; la señal que modela la envolvente |
| frequency | number | No | `220` | Tono en Hz (40 a 12000); se ignora con ruido |
| gainDb | number | No | `0` | Ganancia en dB (-30 a 24) |
| channelMode | string | No | `"mono"` | `mono` lee una forma de onda; `stereo` lee dos formas apiladas, arriba izquierda y abajo derecha |

## Solicitud de ejemplo {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Respuesta de ejemplo {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Notas {#notes}

- La herramienta estima la línea base como la fila con más tinta, toma una amplitud por columna de la imagen y reparte esas columnas por la duración de salida.
- Un fondo liso funciona mejor; el color de fondo se toma de las esquinas. Una imagen sin forma de onda legible devuelve 400 en lugar de un archivo silencioso.
- La salida siempre es WAV PCM de 16 bits a 44.1 kHz. Mono es un canal; estéreo espera dos formas de onda apiladas.
- Esto es sonificación de la imagen, no una restauración. Usa el archivo de audio original cuando necesites el sonido original.

---
description: "Convierte audio entre los formatos MP3, WAV, OGG, FLAC y M4A, o a un tamaño de archivo objetivo."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: aaaac0bdeaee
i18n_hash_version: 2
---

# Convertir audio {#convert-audio}

Convierte archivos de audio entre los formatos habituales, incluidos MP3, WAV, OGG, FLAC y M4A, con una tasa de bits y una frecuencia de muestreo configurables, o comprímelos a un tamaño de archivo objetivo para que el resultado quepa en un límite de subida.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Acepta datos de formulario multipart con un archivo de audio y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | Formato de salida: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | No | `"bitrate"` | Modo de conversión: `bitrate` o `targetSize` |
| bitrateKbps | integer | No | `192` | Tasa de bits de salida en kbps (32 a 320). Se usa cuando el modo es `bitrate` |
| targetSizeKb | number | No | - | Tamaño de archivo objetivo en KB (1 KB = 1000 bytes). Obligatorio cuando el modo es `targetSize`. Solo `mp3` y `m4a` pueden cumplirlo |
| sampleRate | integer | No | frecuencia de origen | Frecuencia de muestreo de salida en Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` o `96000`. 96000 está disponible para formatos distintos de mp3; mp3 llega como máximo a 48000. Omítelo para conservar la frecuencia de origen |

## Solicitud de ejemplo {#example-request}

Convertir a MP3 a 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Comprimir a un objetivo de 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Respuesta de ejemplo {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Notas {#notes}

- Los formatos de entrada admitidos incluyen MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF y OPUS.
- La tasa de bits solo se aplica a los formatos con pérdida (MP3, OGG, M4A). Los formatos sin pérdida como WAV y FLAC ignoran esta configuración.
- La salida MP3 admite frecuencias de muestreo de hasta 48000 Hz. La opción de 96000 Hz solo se aplica a WAV, OGG, FLAC y M4A.
- La tasa de bits de MP3 está limitada por la frecuencia de muestreo: como máximo 64 kbps a 8000 Hz y 160 kbps a 16000 o 22050 Hz. Las solicitudes por encima del límite se rechazan en lugar de reducirse silenciosamente.
- El nombre del archivo de salida conserva el nombre original con la nueva extensión.
- En el modo `targetSize`, la herramienta calcula una tasa de bits constante a partir del objetivo y la duración sondeada del audio, de modo que la salida se queda en el objetivo o por debajo. El resultado del trabajo añade `targetKb`, `targetMet: true` y la `bitrateKbps` elegida.
- El modo objetivo requiere salida `mp3` o `m4a`: son los codificadores de tasa de bits constante cuyo tamaño sigue a la tasa. `wav`, `flac` y `ogg` se rechazan con `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- El modo objetivo nunca baja de 32 kbps. Un objetivo demasiado pequeño para el clip con ese mínimo se rechaza con `AUDIO_TARGET_UNREACHABLE`, y el mensaje indica el tamaño más pequeño que puede alcanzar el audio. Si no se puede sondear la duración, la solicitud falla con `AUDIO_DURATION_UNKNOWN`.
- En el modo objetivo de MP3, la tasa de bits calculada se reduce al límite del formato en frecuencias de muestreo bajas (64 kbps a 8000 Hz, 160 kbps a 16000 o 22050 Hz). El archivo entonces solo sale más pequeño.

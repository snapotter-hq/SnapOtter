---
description: "Ingrandisce un video 2x o 4x con Real-ESRGAN, fotogramma per fotogramma, mantenendo l’audio originale."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: d887f7336aa4
i18n_hash_version: 2
---

# Ingrandisci video {#upscale-video}

Ingrandisce un video a 2x o 4x la sua dimensione. Ogni fotogramma passa per lo stesso modello Real-ESRGAN dello strumento per immagini [Ingrandimento immagine](/it/tools/image/upscale), e il video viene ricostruito alla frequenza di fotogrammi originale con l’audio originale copiato così com’è. Serve una GPU.

## Requisiti {#requirements}

- La funzione IA Upscale & Enhance, installata da Impostazioni > Funzioni IA.
- Una GPU NVIDIA disponibile per il sidecar IA. Su un server solo CPU lo strumento rifiuta di avviarsi (HTTP 400) invece di iniziare un job che richiederebbe ore per ogni clip. La pagina web lo segnala prima del caricamento. Lo strumento per immagini Ingrandimento funziona comunque su una CPU.
- L’ingrandimento video gira sempre sul sidecar del server stesso, mai su un [worker IA remoto](/it/guide/configuration).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Accetta dati multipart con un file video e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | Fattore di ingrandimento, `2` oppure `4` |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limiti {#limits}

Ogni limite è una variabile d’ambiente, e `0` disattiva quel limite.

| Variabile | Predefinito | Limita |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Durata del clip in secondi |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Totale dei fotogrammi dopo la decodifica |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Larghezza per altezza di ogni fotogramma in uscita (circa 4K) |

Un clip oltre un limite riceve 400 prima che parta qualsiasi job. I fotogrammi restano su disco come file PNG mentre il job è in esecuzione, quindi tieni conto dello spazio libero nella directory temporanea quando alzi questi valori. `MAX_VIDEO_DURATION_S` e il timeout del job continuano ad applicarsi in aggiunta.

## Note {#notes}

- L’output mantiene contenitore e frequenza di fotogrammi della sorgente. Ogni flusso audio viene copiato senza ricodifica, quindi la sincronia non si sposta. I flussi di sottotitoli e di dati non vengono riportati.
- L’output è H.264 a 8 bit (o il codec nativo del contenitore). Le sorgenti HDR e a 10 bit escono come SDR a 8 bit.
- L’avanzamento viene riportato per fotogramma. Il modello viene caricato una volta per clip, e un sidecar già caldo lo tiene caricato per il successivo.
- Una sorgente senza frequenza di fotogrammi leggibile risponde 400.

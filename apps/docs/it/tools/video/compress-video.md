---
description: "Riduci la dimensione del file video con il controllo della qualità o a una dimensione file target."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: def297e5ef2e
i18n_hash_version: 2
---

# Comprimi Video {#compress-video}

Riduci la dimensione dei file video con una forza di compressione configurabile e una riduzione opzionale della risoluzione, oppure comprimili a una dimensione file target per rientrare in un limite di caricamento.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Accetta dati form multipart con un file video e un campo JSON `settings`. Questo è un endpoint asincrono: restituisce `202 Accepted` immediatamente e l'avanzamento viene trasmesso tramite SSE su `GET /api/v1/jobs/{jobId}/progress`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Modalità di compressione: `quality` o `targetSize` |
| quality | string | No | `"balanced"` | Forza di compressione: `light`, `balanced`, `strong`. Usato quando la modalità è `quality` |
| resolution | string | No | `"original"` | Risoluzione di output: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | Dimensione file target in KB (1 KB = 1000 byte). Obbligatoria quando la modalità è `targetSize` |

## Esempio di richiesta {#example-request}

Comprimi con un livello di qualità e una risoluzione:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Comprimi a un target di 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Note {#notes}

- Il preset `light` conserva una qualità quasi originale. Il preset `strong` riduce la dimensione del file in modo aggressivo a scapito della fedeltà visiva.
- Ridurre la risoluzione (ad es. da 4K a 720p) si somma alla compressione per una riduzione significativa delle dimensioni.
- Gli aggiornamenti sull'avanzamento sono disponibili tramite SSE su `GET /api/v1/jobs/{jobId}/progress` finché il job non è completato.
- Nella modalità `targetSize`, lo strumento ricava un bitrate video dal target e dalla durata rilevata del video, sottrae la quota della traccia audio e codifica in MP4 H.264. Misura il risultato e riprova una volta a un bitrate inferiore se il file è ancora sopra; il risultato del job aggiunge quindi `targetKb` e `targetMet: true`.
- La modalità target scrive sempre MP4 H.264. `quality` viene ignorato e `resolution` si applica comunque.
- L'interfaccia web offre i preset Discord (10 MB), WhatsApp (16 MB) ed Email (25 MB), che inviano `targetSizeKb` pari a 10000, 16000 e 25000.
- Un target troppo piccolo per un'immagine guardabile viene rifiutato con `TARGET_SIZE_EXCEEDED` invece di restituire una presentazione. Un video la cui durata non può essere rilevata fallisce con `MEDIA_UNDECODABLE`.

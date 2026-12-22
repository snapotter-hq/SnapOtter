---
description: "Aumenta la frequenza dei fotogrammi di un video generando nuovi fotogrammi intermedi."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: a439618970cd
i18n_hash_version: 2
---

# Interpola video {#interpolate-video}

Aumenta la frequenza dei fotogrammi di un video generando fotogrammi intermedi con stima del movimento. Una clip a 30 fps diventa 60 fps reali invece di duplicare ogni fotogramma. Richiede molta CPU ed è molto più lento di [Cambia FPS](/it/tools/video/change-fps).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Accetta dati multipart con un file video e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` imposta una frequenza obiettivo assoluta. `multiplier` moltiplica quella di origine |
| fps | number | No | `60` | Frequenza obiettivo (1-240), usata quando `mode` è `fps` |
| multiplier | number | No | `2` | Moltiplicatore della frequenza di origine, `2` o `4`, usato quando `mode` è `multiplier` |
| quality | string | No | `standard` | `standard` o `high`. `high` amplia la ricerca del movimento e costa molta più CPU |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Note {#notes}

- L’output mantiene contenitore e audio della sorgente. La traccia audio viene copiata, quindi durata e sincronia non cambiano.
- La stima del movimento fatica con occlusioni e tagli netti, che possono sbavare i bordi. `high` cerca di più ma non elimina il problema.
- Un moltiplicatore richiede una frequenza di origine leggibile. Un file senza frequenza o con frequenza `0/0` risponde 400 e chiede una frequenza obiettivo.
- Questo strumento gira come job lungo. Una clip 1080p di dieci minuti a 2x può richiedere molti minuti.

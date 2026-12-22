---
description: "Separa un brano in stem di voce, batteria, basso e altro con Demucs, come file distinti in uno ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 56a5a7528dd5
i18n_hash_version: 2
---

# Separazione degli stem {#stem-separation}

Separa un brano in stem che puoi remixare, campionare o su cui puoi cantare. La modalità a due stem restituisce la voce e tutto il resto (un acapella e una base strumentale). La modalità a quattro stem restituisce batteria, basso, other e voce. La separazione viene eseguita sul tuo server con Demucs, quindi la traccia non esce mai dalla tua rete.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Accetta dati form multipart con un file audio e una stringa JSON `settings` facoltativa.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` restituisce `vocals` e `accompaniment`. `four-stem` restituisce `drums`, `bass`, `other` e `vocals`. |
| model | string | No | `"htdemucs"` | `htdemucs` è il modello standard. `htdemucs_ft` esegue quattro modelli ottimizzati (fine-tuned), richiede circa quattro volte più tempo e separa in modo un po' più pulito. |
| outputFormat | string | No | `"mp3"` | Formato di ogni stem: `mp3` (320 kbps), `wav` (16 bit) oppure `flac` (16 bit). |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Esempio di risposta {#example-response}

Questo è uno strumento asincrono. L'API restituisce subito `202 Accepted`:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Segui l'avanzamento tramite SSE su `GET /api/v1/jobs/{jobId}/progress`. Quando il job termina, il flusso SSE consegna il risultato finale con un `downloadUrl`. Il download è uno ZIP chiamato `<file>_stems.zip` che contiene un file per stem, ad esempio `song_vocals.wav` e `song_drums.wav`. Il risultato del job elenca i nomi degli stem in `resultPayload.stems`.

## Note {#notes}

- Richiede l'installazione del bundle di funzionalità **stem-separation**. Se il bundle non è disponibile, restituisce `409` con il codice `FEATURE_NOT_INSTALLED`, `feature` mancante, `featureName` e `estimatedSize`. Il bundle pesa circa 2-3 GB e include i pesi di entrambi i modelli, quindi non viene scaricato nulla al momento della richiesta.
- La separazione è lenta su CPU: aspettati un tempo pari a diverse volte la durata del brano, e circa quattro volte tanto con `htdemucs_ft`. Una GPU NVIDIA la accelera molto.
- Funziona qualsiasi input che il server riesca a decodificare. La separazione vera e propria gira a 44,1 kHz stereo, quindi una sorgente mono produce due canali identici per ogni stem. Ogni stem viene poi ricampionato alla frequenza di campionamento della sorgente (gli stem MP3 arrivano al massimo a 48 kHz).
- I brani più lunghi di `STEM_MAX_DURATION_S` (20 minuti per impostazione predefinita) ricevono un `400`, perché il modello tiene l'intero brano in memoria più volte. Aumenta il valore, o impostalo a 0 per nessun limite, solo se il container ha la memoria necessaria.
- Uno stem può contenere deboli tracce di altri strumenti. È il modo in cui funziona il modello, non un difetto del file.
- La separazione degli stem viene sempre eseguita sul sidecar AI locale e non viene delegata a un worker AI remoto.

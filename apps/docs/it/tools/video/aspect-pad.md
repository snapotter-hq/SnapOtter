---
description: "Adatta un video a un rapporto d'aspetto social con barre a tinta unita, un riempimento sfocato o un ritaglio."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 3ea640ee0e0f
i18n_hash_version: 2
---

# Riempimento del rapporto d'aspetto {#aspect-pad}

Adatta un video a un rapporto d'aspetto di destinazione. Lo strumento può aggiungere barre a tinta unita, riempire lo spazio extra con una copia sfocata del video o ritagliare il fotogramma alla forma di destinazione.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Accetta dati di form multipart con un file video e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | Rapporto d'aspetto di destinazione: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` o `custom` |
| ratioW | integer | No | `1` | Larghezza del rapporto personalizzato (1-100), usata quando `target` è `custom` |
| ratioH | integer | No | `1` | Altezza del rapporto personalizzato (1-100), usata quando `target` è `custom` |
| fill | string | No | `"pad"` | Come raggiungere il rapporto di destinazione: `pad`, `blur` o `crop` |
| color | string | No | `"#000000"` | Colore esadecimale per le barre quando `fill` è `pad` (es. `"#000000"` per il nero) |
| blur | number | No | `20` | Sigma della sfocatura gaussiana per lo sfondo quando `fill` è `blur` (2-50) |

## Preset e modalità di riempimento {#presets-and-fill-modes}

Quattro preset coprono i formati social più comuni. L'output mantiene la risoluzione della sorgente, quindi la tela cresce (o viene ritagliata) attorno al video invece di essere renderizzata a una dimensione in pixel fissa.

| Preset | Uso tipico |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Storie |
| `4:5` | Post del feed di Instagram |
| `1:1` | Post quadrati del feed |
| `16:9` | YouTube e altri video orizzontali |

Per qualsiasi altra forma, imposta `target` su `custom` e passa `ratioW` e `ratioH` come interi da 1 a 100. Ad esempio, `ratioW: 21` e `ratioH: 9` danno un fotogramma ultrawide 21:9.

L'impostazione `fill` decide cosa succede allo spazio tra il video e il rapporto di destinazione:

| Modalità | Risultato |
|------|--------|
| `pad` | Mantiene il fotogramma alla sua dimensione nativa e aggiunge barre a tinta unita in `color` attorno. |
| `blur` | Mantiene il fotogramma alla sua dimensione nativa sopra una copia sfocata e ridimensionata del video. `blur` imposta l'intensità della sfocatura, da 2 a 50. |
| `crop` | Ridimensiona il video per coprire la forma di destinazione e ritaglia l'eccedenza. La tela è il rapporto di destinazione più grande che entra nella sorgente, quindi il ritaglio non ingrandisce mai il video. |

Ad esempio, per ritagliare una clip orizzontale per un post del feed di Instagram:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Note {#notes}

- Se la sorgente corrisponde già al rapporto di destinazione, non ci sono barre da aggiungere e l'output mantiene le dimensioni della sorgente.
- Usa `9:16` per i formati verticali/ritratto dei social media (TikTok, Reels, Shorts) e `4:5` per i post del feed di Instagram, che mostrano più spazio verticale del 1:1 senza l'altezza di un Reel completo.
- La traccia audio viene copiata senza ricodifica e l'output mantiene il contenitore di input.
- Per un riempimento sfocato invece che a tinta unita, imposta `fill` su `blur`.

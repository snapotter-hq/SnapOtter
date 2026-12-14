---
description: "Genera un testo alternativo di una frase per un’immagine con un modello BLIP locale."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 01349ce7dfc4
i18n_hash_version: 2
---

# Testo alternativo IA {#ai-alt-text}

Descrivi un’immagine in una frase da incollare in un attributo `alt`. La didascalia viene eseguita sul tuo server con un modello Salesforce BLIP locale, quindi l’immagine non lascia la tua rete.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Accetta dati di form multipart con un’immagine e una stringa JSON `settings` facoltativa.

## Parametri {#parameters}

| Impostazione | Valori | Predefinito | Effetto |
|--------------|--------|-------------|---------|
| `length` | `short`, `medium`, `detailed` | `short` | Limita il testo a circa 80, 140 o 220 caratteri. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutro dà una descrizione semplice. Descrittivo chiede una scena più ricca. |

## Richiesta di esempio {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Cosa ottieni {#what-you-get-back}

Il risultato è un file `.txt` di testo semplice con la didascalia. Il risultato del job contiene anche i campi `caption`, `length`, `style` e `truncated`.

## Note {#notes}

- Le didascalie sono generate da un modello. Controlla e modifica il testo prima di pubblicarlo.
- Richiede il pacchetto `blip-image-captioning`. Senza, la rotta risponde `409 FEATURE_NOT_INSTALLED`.
- La prima richiesta carica il modello e può richiedere più tempo.
- Le immagini animate sono descritte dal primo fotogramma.

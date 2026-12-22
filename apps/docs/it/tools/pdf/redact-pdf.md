---
description: "Rimuovi in modo permanente il testo, o qualsiasi area che disegni, da un PDF (redazione reale verificata)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: f11b8c80067c
i18n_hash_version: 2
---

# Redigi PDF {#redact-pdf}

Rimuovi in modo permanente il testo specificato, o qualsiasi regione di una pagina che segni, da un PDF usando una redazione reale verificata. Il contenuto redatto viene rimosso completamente dal file, non semplicemente coperto con un riquadro nero.

Nell'app, fai clic su **Draw areas** per aprire le pagine e trascina dei riquadri su tutto ciò che deve sparire: testo, immagini, contenuti scansionati, firme. Trascina un riquadro per spostarlo, o il suo angolo per ridimensionarlo. Le aree segnate si applicano a un file alla volta.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Accetta dati di form multipart con un file PDF e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| terms | string[] | Uno tra `terms` o `areas` | `[]` | Stringhe di testo da redigere (fino a 50 termini, ciascuno fino a 200 caratteri) |
| areas | object[] | Uno tra `terms` o `areas` | `[]` | Regioni da redigere, fino a 200. Ognuna è `{page, x, y, w, h}`: `page` parte da 0, e `x`, `y`, `w`, `h` sono frazioni della pagina così come visualizzata (origine in alto a sinistra, rotazione della pagina e area di ritaglio applicate) |
| fill | string | No | `"black"` | Colore del riquadro lasciato: `black` o `white` |
| caseSensitive | boolean | No | `false` | Se la corrispondenza distingue tra maiuscole e minuscole |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Oscura una regione in base alla posizione (qui, un riquadro vicino alla parte superiore della pagina 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Note {#notes}

- Formato di input accettato: `.pdf`.
- Questo è uno strumento veloce (sincrono) che restituisce direttamente il risultato.
- Questo esegue una redazione reale: il testo corrispondente viene rimosso dal flusso di contenuti del PDF, non semplicemente oscurato visivamente.
- Il campo `found` nella risposta indica quante occorrenze di termini sono state redatte; `areas` indica quante regioni sono state applicate.
- Il contenuto di testo e immagini sotto una regione viene rimosso: il testo nell'area viene eliminato dalla pagina e i pixel dell'immagine in quel punto vengono azzerati. Il risultato viene riaperto e controllato, e la richiesta fallisce se del testo in una regione è ancora estraibile.
- Puoi redigere fino a 50 termini e 200 aree in una singola richiesta. Una richiesta richiede almeno uno dei due.

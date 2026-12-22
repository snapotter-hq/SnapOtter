---
description: "Crea grafici a barre, a linee o a torta da dati CSV o JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 1390f69f04e3
i18n_hash_version: 2
---

# Generatore di Grafici {#chart-maker}

Crea grafici a barre, a linee o a torta da dati CSV o JSON. Restituisce un'immagine PNG del grafico renderizzato.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Accetta dati form multipart con un file CSV o JSON e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | Tipo di grafico: `bar`, `line`, `pie` |
| title | string | No | - | Titolo del grafico (massimo 120 caratteri) |
| width | integer | No | `960` | Larghezza del grafico in pixel (320-2048) |
| height | integer | No | `540` | Altezza del grafico in pixel (240-1536) |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Note {#notes}

- Carica un file `.csv` o `.json`. Il formato dei dati viene letto dal contenuto del file, quindi un file CSV chiamato `.json` viene comunque analizzato.
- La colonna dei valori è la colonna più a destra che contiene numeri in più della metà delle sue righe. Una colonna all'estrema destra con valori negativi viene ignorata, perché i valori del grafico non possono essere negativi.
- La colonna delle etichette è la colonna più a sinistra che non contiene numeri in più della metà delle sue righe.
- Quando ogni colonna è numerica, la prima colonna viene usata per le etichette e l'ultima per i valori.
- Una singola colonna di numeri viene rappresentata con le righe numerate 1, 2, 3.
- La prima riga viene trattata come intestazione quando nessuna delle sue celle è un numero.
- L'input JSON può essere un array di oggetti (`label` e `value` se presenti, altrimenti le colonne vengono rilevate come per il CSV), un oggetto da nome a numero, oppure un array racchiuso in una proprietà, come `{"data": [...]}`.
- I numeri scritti per la visualizzazione, come `"1,200"` e `$40`, vengono letti come numeri.
- Fino a 100 punti dati per impostazione predefinita, aumentabili con `MAX_CHART_DATA_POINTS` (0 rimuove il limite). Tutti i valori devono essere maggiori o uguali a zero.
- L'output è sempre un'immagine PNG indipendentemente dal formato di input.

---
description: "Disponi più pagine PDF per foglio (2-up, 4-up, ecc.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: a50a4e71e281
i18n_hash_version: 2
---

# Pagine per foglio (N-up) {#n-up-pdf}

Disponi più pagine per foglio per risparmiare carta in fase di stampa, ad esempio con layout 2-up o 4-up.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Accetta dati di form multipart con un file PDF e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| perSheet | integer | No | `2` | Pagine per foglio: `2`, `3`, `4`, `8`, `9`, `12`, o `16` |
| border | boolean | No | `true` | Disegna un bordo attorno a ogni pagina. Imposta su `false` per stampare senza le linee tra le pagine |
| margin | number | No | `0` | Spazio attorno a ogni pagina disposta, in punti (0-72). `0` mantiene il layout predefinito |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Note {#notes}

- Le pagine sono disposte in ordine di lettura (da sinistra a destra, dall'alto verso il basso).
- La dimensione della pagina di output corrisponde a quella originale; le singole pagine vengono ridimensionate per adattarsi alla griglia.
- Un documento di 20 pagine con `perSheet: 4` produce un output di 5 pagine.
- Imposta `"border": false` per omettere la cornice attorno a ogni pagina disposta.
- `margin` aggiunge spazio attorno a ogni pagina sul foglio, in punti. Un punto è 1/72 di pollice, quindi `18` lascia uno spazio di un quarto di pollice. Il valore è limitato a 72 punti.

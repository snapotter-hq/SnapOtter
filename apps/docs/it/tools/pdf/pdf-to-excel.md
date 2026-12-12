---
description: "Estrai le tabelle di un PDF in una cartella di lavoro Excel o in file CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 99c939b29aa1
i18n_hash_version: 2
---

# PDF in Excel {#pdf-to-excel}

Porta le tabelle di un PDF in un foglio di calcolo. Per impostazione predefinita ogni tabella rilevata diventa un foglio a sé in una cartella di lavoro `.xlsx`, con il nome della pagina di provenienza (per esempio `Page 3 Table 1`).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Accetta dati di form multipart con un file PDF e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Predefinito | Descrizione |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` estrae solo le tabelle rilevate. `text` scrive un foglio per pagina con una riga per riga di testo. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` restituisce una cartella di lavoro con un foglio per tabella o pagina. `csv` restituisce un singolo `.csv` quando c'è un solo foglio, altrimenti un `.zip` con un file per foglio. |
| `pages` | string | tutte le pagine | Pagine da leggere, con la stessa sintassi degli altri strumenti per pagine: `1-3, 5, 8-10`. `z` è l'ultima pagina. |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Note {#notes}

- Formato di input accettato: `.pdf`.
- È uno strumento di lunga durata: un singolo file restituisce `202` con un `jobId`, e l'avanzamento arriva da `/api/v1/jobs/{jobId}/progress`.
- Il rilevamento delle tabelle legge le linee che il PDF traccia intorno alle celle. Una tabella separata solo da spazi può tornare con celle unite o divise, oppure non tornare affatto; la modalità `text` è il ripiego onesto per quelle pagine. L'OCR non fa parte di questo strumento, quindi una pagina scansionata deve prima passare da [PDF OCR](./ocr-pdf).
- Le celle sono scritte come testo, così gli zeri iniziali e i numeri di conto lunghi sopravvivono. Dopo l'apertura Excel può proporre di convertire le celle che sembrano numeriche.
- Con l'output `csv`, una cella che inizia con `=`, `+`, `-` o `@` viene scritta con un apostrofo iniziale, così Excel e LibreOffice la mostrano come testo invece di eseguirla come formula. I numeri semplici come `-3` restano invariati. L'output `xlsx` salva già ogni cella come testo.
- Diventano fogli solo le pagine con livello di testo e tabelle rilevate. Quando ogni pagina è una scansione la richiesta fallisce con un 422 `NO_TEXT_LAYER` che propone l'OCR; quando le pagine hanno testo ma nessuna tabella con linee fallisce con un 422 che nomina la modalità `text`. Le pagine saltate in un documento misto sono contate nel campo `scannedPages`.
- I campi `sheets`, `tables` e `pages` della risposta indicano quanto è stato estratto.

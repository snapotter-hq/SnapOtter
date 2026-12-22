---
description: "Modifica un PDF nel browser o tramite l'API: cambia il testo, annota, compila moduli, firma, oscura e riordina le pagine."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: cdc17f16020c
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Un editor PDF completo. Nell'app web si apre su `/pdf-editor` e comprende la modifica del testo esistente, l'aggiunta di testo e immagini, annotazioni e commenti, compilazione e creazione di moduli, firme visive e con certificato, oscuramento, gestione delle pagine, segnalibri, metadati, intestazioni, piè di pagina, numeri Bates, filigrane, opzioni di esportazione e confronto tra due PDF. Consulta la [guida al PDF Editor](/it/guide/pdf-editor) per ogni funzione, le scorciatoie da tastiera e i limiti.

Ogni salvataggio viene costruito sul server a partire da un documento di modifica, quindi il PDF scaricato non proviene mai dal browser.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Accetta dati multipart form. È una route personalizzata: le modifiche vanno in un campo JSON `ops` invece del campo standard `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| ops | JSON string or file part | Yes | - | Il documento di modifica (versione 1). Invialo come parte file se supera 1 MB |
| sessionId | string | Uno tra `sessionId` o `file` | - | Una sessione dell'editor creata con `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | Uno tra `sessionId` o `file` | - | Un PDF per una modifica singola, senza sessione. Le modifiche che richiedono immagini, PDF o certificati aggiunti richiedono una sessione |
| password | string | No | - | Password di apertura di un `file` cifrato |
| clientJobId | string | No | - | ID facoltativo per il monitoraggio dell'avanzamento via SSE |
| fileId | string | No | - | ID facoltativo della libreria file in cui salvare il risultato modificato |
| saveMode | string | No | - | `new` o `overwrite`, da usare con `fileId` |

Le route di sessione, lo schema completo del documento di modifica e un esempio sono nel [riferimento dell'API REST](/it/api/rest#pdf-editor).

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Un salvataggio che non riesce a completarsi entro la finestra di attesa sincrona restituisce `202` con un `jobId` e `progressUrl`. Connettiti a `/api/v1/jobs/<jobId>/progress` e leggi gli stessi campi dal risultato di completamento.

## Notes {#notes}

- Formato di input accettato: `.pdf`.
- `warnings` elenca ciò che il salvataggio non ha potuto eseguire con esattezza, come un ripiego di font o una firma digitale esistente che le modifiche invalidano. Ognuno ha un `code`, l'`objectId` a cui si riferisce e un messaggio.
- I limiti (pagine, oggetti, dimensione del documento di modifica, file aggiunti, sessioni aperte) provengono dalle variabili `PDF_EDITOR_*` in [Configurazione](/it/guide/configuration#processing-limits).

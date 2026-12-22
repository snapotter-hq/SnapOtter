---
description: "Rimuovi la protezione di foglio e cartella di lavoro dai file Office, o decifra un file con una password nota."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 6ae12d5fad91
i18n_hash_version: 2
---

# Sblocca file Office {#unlock-office}

Rimuovi la protezione di foglio e cartella di lavoro da un file Excel, oppure decifra un file .xlsx, .docx o .pptx quando conosci la password.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Accetta dati di modulo multipart con un file Office e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| password | string | No | - | Password per decifrare un file crittografato (1-256 caratteri) |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Note {#notes}

- La protezione di foglio e cartella di lavoro non è crittografia. Lascia vuota la password per rimuoverla senza password.
- Per un file crittografato con una password di apertura, inserisci quella password nel campo delle impostazioni.
- Vengono rimossi solo gli elementi di protezione. Valori, formule, stili e relazioni restano invariati.
- Una password errata restituisce un errore 400 e nessun file di output.
- I vecchi file .xls, .doc e .ppt usano un formato binario diverso e non sono supportati.

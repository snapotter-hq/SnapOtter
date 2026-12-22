---
description: "Compila i campi modulo di un PDF e appiattisci il risultato."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: c63b4d11d234
i18n_hash_version: 2
---

# Compila modulo PDF {#fill-pdf-form}

Digita valori nei campi AcroForm di un PDF e, per impostazione predefinita, incorporali nella pagina in modo che il download non sia più un modulo modificabile.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Accetta dati modulo multipart con un file PDF e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| fields | object | No | `{}` | Nome campo verso valore. Le chiavi sono i nomi dei campi AcroForm del modulo, fino a 500 caratteri ciascuna, e la mappa contiene al massimo 200 voci. |
| flatten | boolean | No | `true` | Incorpora i widget compilati nel contenuto della pagina. Imposta `false` per mantenere il modulo modificabile. |

### Tipi di campo {#field-values}

| Tipo di campo | Valore |
|------------|-------|
| Testo e testo multiriga | stringa, fino a 20.000 caratteri |
| Casella di controllo | booleano (`true` la seleziona) |
| Gruppo di pulsanti di opzione | stringa che indica l'opzione scelta, come `"Yes"` |
| Casella combinata | stringa che indica l'opzione scelta |
| Casella di riepilogo | stringa, o un array di stringhe per un elenco a selezione multipla (fino a 100 valori, ciascuno fino a 2.000 caratteri) |

I nomi provengono dal PDF stesso. Un nome condiviso da più widget gestisce l'intero gruppo: un gruppo di pulsanti di opzione accetta l'opzione il cui stato attivo indichi, e un campo ripetuto su più pagine viene compilato su ognuna. Un campo contrassegnato dal documento come di sola lettura viene lasciato intatto ed elencato in `readOnly`. Un nome richiesto per cui il documento non ha alcun widget viene elencato in `unmatched`. I campi firma non possono essere compilati, quindi un nome di firma richiesto viene ignorato e segnalato come non abbinato.

L'app web legge gli stessi nomi quando carichi un PDF: mostra ogni campo, lascia disattivati quelli di sola lettura, salta le firme e invia i valori modificabili come `fields`.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Note {#notes}

- Formato di input accettato: `.pdf`.
- Questo è uno strumento veloce (sincrono) che restituisce direttamente il risultato.
- `flatten` è `true` per impostazione predefinita. I valori incorporati restano visibili come testo statico e l'output non contiene campi interattivi. Con `flatten: false`, i valori restano modificabili in un visualizzatore PDF.
- `filled` conta i nomi di campo impostati dalla richiesta. `unmatched` e `readOnly` elencano i nomi richiesti che non sono stati scritti.
- I moduli XFA sono un formato diverso e non possono essere compilati qui; la richiesta fallisce con `XFA_FORM_UNSUPPORTED`.
- Un PDF senza campi compilabili, incluso un documento scansionato senza livello di testo, fallisce con `NO_FORM_FIELDS`.
- La compilazione richiede PyMuPDF. Quando non è installato, la richiesta fallisce con `ENGINE_UNAVAILABLE` (503).

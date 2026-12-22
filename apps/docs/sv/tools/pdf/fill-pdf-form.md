---
description: "Fyll i en PDFs formulärfält och platta till resultatet."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: d012bf1abc8f
i18n_hash_version: 2
---

# Fyll i PDF-formulär {#fill-pdf-form}

Skriv in värden i en PDFs AcroForm-fält och baka som standard in dem i sidan så att nedladdningen inte längre är ett redigerbart formulär.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Tar emot multipart-formulärdata med en PDF-fil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Krävs | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| fields | object | Nej | `{}` | Fältnamn till värde. Nycklarna är formulärets AcroForm-fältnamn, upp till 500 tecken vardera, och mappningen innehåller högst 200 poster. |
| flatten | boolean | Nej | `true` | Bakar in de ifyllda widgetarna i sidinnehållet. Ställ in på `false` för att behålla formuläret redigerbart. |

### Fälttyper {#field-values}

| Fälttyp | Värde |
|------------|-------|
| Text och flerradig text | sträng, upp till 20 000 tecken |
| Kryssruta | boolesk (`true` markerar den) |
| Radiogrupp | sträng som namnger det valda alternativet, till exempel `"Yes"` |
| Kombinationsruta | sträng som namnger det valda alternativet |
| Listruta | sträng, eller en array av strängar för en lista med flera val (upp till 100 värden, vardera upp till 2 000 tecken) |

Namnen kommer från PDF:en själv. Ett namn som delas av flera widgetar hanterar hela gruppen: en radiogrupp tar det alternativ vars aktiva läge du anger, och ett fält som upprepas på flera sidor fylls i på varje sida. Ett fält som dokumentet markerar som skrivskyddat lämnas orört och listas i `readOnly`. Ett begärt namn som dokumentet inte har någon widget för listas i `unmatched`. Signaturfält kan inte fyllas i, så ett begärt signaturnamn ignoreras och rapporteras som omatchat.

Webbappen läser samma namn när du laddar upp en PDF: den visar varje fält, lämnar skrivskyddade fält inaktiverade, hoppar över signaturer och skickar de redigerbara värdena som `fields`.

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Exempelsvar {#example-response}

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

## Anteckningar {#notes}

- Godkänt indataformat: `.pdf`.
- Det här är ett snabbt (synkront) verktyg som returnerar resultatet direkt.
- `flatten` är `true` som standard. Inbakade värden förblir synliga som statisk text och utdata har inga interaktiva fält. Med `flatten: false` förblir värdena redigerbara i en PDF-läsare.
- `filled` räknar de fältnamn som begäran ställde in. `unmatched` och `readOnly` listar begärda namn som inte skrevs.
- XFA-formulär är ett annat format och kan inte fyllas i här; begäran misslyckas med `XFA_FORM_UNSUPPORTED`.
- En PDF utan ifyllbara fält, inklusive en skanning utan textlager, misslyckas med `NO_FORM_FIELDS`.
- Ifyllning kräver PyMuPDF. När det inte är installerat misslyckas begäran med `ENGINE_UNAVAILABLE` (503).

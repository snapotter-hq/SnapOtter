---
description: "Verwijder tekst, of een willekeurig getekend gebied, permanent uit een PDF (geverifieerde echte redactie)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: c1e09a425976
i18n_hash_version: 2
---

# PDF zwartlakken {#redact-pdf}

Verwijder opgegeven tekst, of elk gebied van een pagina dat je markeert, permanent uit een PDF met geverifieerde echte redactie. De geredigeerde inhoud wordt volledig uit het bestand verwijderd, niet alleen afgedekt met een zwart vlak.

Klik in de app op **Draw areas** om de pagina's te openen en sleep vakken over alles wat weg moet: tekst, afbeeldingen, gescande inhoud, handtekeningen. Sleep een vak om het te verplaatsen, of sleep aan de hoek om het formaat te wijzigen. Gemarkeerde gebieden gelden voor één bestand tegelijk.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Accepteert multipart-formuliergegevens met een PDF-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| terms | string[] | Een van `terms` of `areas` | `[]` | Te redigeren tekststrings (tot 50 termen, elk tot 200 tekens) |
| areas | object[] | Een van `terms` of `areas` | `[]` | Te redigeren gebieden, tot 200. Elk is `{page, x, y, w, h}`: `page` begint bij 0, en `x`, `y`, `w`, `h` zijn fracties van de pagina zoals weergegeven (oorsprong linksboven, paginarotatie en bijsnijdkader toegepast) |
| fill | string | Nee | `"black"` | Kleur van het achterblijvende vlak: `black` of `white` |
| caseSensitive | boolean | Nee | `false` | Of matching hoofdlettergevoelig is |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Een gebied zwart maken op positie (hier een vak bovenaan pagina 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Voorbeeldantwoord {#example-response}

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

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.pdf`.
- Dit is een snel (synchroon) hulpmiddel dat het resultaat direct teruggeeft.
- Dit voert echte redactie uit: overeenkomende tekst wordt uit de PDF-inhoudsstroom verwijderd, niet alleen visueel verhuld.
- Het veld `found` in het antwoord geeft aan hoeveel voorkomens van termen zijn geredigeerd; `areas` geeft aan hoeveel gebieden zijn toegepast.
- Tekst en afbeeldingen onder een gebied worden verwijderd: tekst in het gebied wordt van de pagina gewist en afbeeldingspixels daar worden leeggemaakt. Het resultaat wordt opnieuw geopend en gecontroleerd, en het verzoek mislukt als er nog tekst in een gebied extraheerbaar is.
- Je kunt in één verzoek tot 50 termen en 200 gebieden redigeren. Een verzoek heeft minstens een van beide nodig.

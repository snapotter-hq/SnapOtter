---
description: "Voeg meerdere tekst-, Markdown- of e-mailbestanden in de door jou gekozen volgorde samen tot één bestand."
i18n_source_hash: 8d6dfe233283
i18n_provenance: machine
i18n_output_hash: 113c241fdbf3
i18n_hash_version: 2
---

# Tekstbestanden samenvoegen {#merge-text}

Voeg meerdere tekst-, Markdown- of e-mailbestanden samen tot één bestand. De bestanden worden in de volgorde van uploaden aan elkaar gezet, dus wijzig de volgorde in de bestandenlijst voordat je start als die ertoe doet.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/files/merge-text`

Accepteert multipart-formuliergegevens met twee of meer tekstbestanden en een optionele JSON-tekenreeks `settings`.

## Parameters {#parameters}

| Parameter | Type | Standaard | Beschrijving |
|-----------|------|---------|-------------|
| `separator` | string | `"blank-line"` | Wat tussen de bestanden komt: `"blank-line"`, `"rule"` (een `---`-regel) of `"filename-heading"` (de naam van elk bestand als kop) |

## Voorbeeldaanvraag {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/merge-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@chapter-1.md" \
  -F "file=@chapter-2.md" \
  -F 'settings={"separator":"filename-heading"}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/merged.md",
  "originalSize": 8200,
  "processedSize": 8240
}
```

## Opmerkingen {#notes}

- Accepteert `.txt`-, `.md`-, `.markdown`-, `.csv`-, `.log`- en `.eml`-bestanden, tussen 2 en 50 per aanvraag.
- Elk tekstbestand moet UTF-8-tekst zijn. Een binair bestand of een tekstbestand zonder UTF-8 wordt geweigerd, met de naam in de foutmelding.
- Elk `.eml`-bestand wordt voor het samenvoegen afgevlakt: een kort blok met `From`, `To`, `Date` en `Subject` met alleen de kopregels die het bericht heeft, een `Attachments`-regel met de bestandsnamen van de bijlagen als die er zijn, en dan de berichttekst. De inhoud van bijlagen wordt niet meegenomen.
- Het `text/plain`-deel van een e-mail gaat voor; een bericht met alleen HTML wordt omgezet naar leesbare tekst. Een `.eml`-bestand dat niet kan worden gelezen, wordt met de naam in de foutmelding geweigerd.
- Als alle invoerbestanden dezelfde extensie hebben, behoudt de uitvoer die (`merged.md`, `merged.log`). Gemengde invoer en elke upload met een `.eml` leveren `merged.txt` op.
- Met `filename-heading` gebruikt Markdown-uitvoer `# name.md`-koppen; platte-tekstuitvoer gebruikt `==> name.txt <==`-markeringsregels.
- Lege regels aan het einde van elk bestand worden weggesneden, zodat het scheidingsteken netjes tussen de documenten staat. Een byte-order mark aan het begin wordt weggelaten.
- CSV-bestanden worden als platte tekst samengevoegd. Gebruik [CSV's samenvoegen](./merge-csvs) om tabellen met één koprij te combineren.

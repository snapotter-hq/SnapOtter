---
description: "Verklein de bestandsgrootte van afbeeldingen op basis van kwaliteitsniveau of naar een doelbestandsgrootte."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: ecea7273ee4f
i18n_hash_version: 2
---

# Afbeelding comprimeren {#compress}

Verklein de bestandsgrootte van afbeeldingen door een kwaliteitsniveau of een doelbestandsgrootte in kilobytes op te geven. De tool gebruikt iteratieve binaire zoekopdrachten om doelgroottes nauwkeurig te bereiken.

Doelgroottes rekenen 1 KB als 1000 bytes, zoals uploadformulieren doen, dus een doel van 20 KB levert nooit meer dan 20.000 bytes op. Voor formaten met een kwaliteitsinstelling verlaagt de tool eerst de kwaliteit en verkleint daarna de afbeelding stap voor stap, met de uiteindelijke breedte en hoogte in `resizedTo`. Geanimeerde PNG (APNG) heeft geen kwaliteitsinstelling, dus de doelgroottemodus behoudt eerst minder frames (waarbij vervallen vertragingen worden opgeteld bij de behouden frames zodat de totale duur gelijk blijft) en schaalt de frames pas daarna omlaag; GIF heeft evenmin een kwaliteitsinstelling en wordt direct verkleind. Lukt het zelfs met de kleinste stap niet om het doel te halen, dan mislukt het verzoek met een melding die dat zegt.

De minimale-groottemodus werkt andersom. Sommige uploadformulieren weigeren een bestand dat te klein is. Zet `mode` op `minSize` en `minSizeKb` op de ondergrens: de tool behoudt een bestand dat die grens al haalt, verhoogt daarna de kwaliteit, schaalt vervolgens op binnen de afmetingslimieten en vult ten slotte een JPEG aan met een commentaarsegment. De respons meldt `minSizeAlreadyAbove` als de invoer al groot genoeg was, `minSizeUpscaledTo` als er is opgeschaald en `minSizePadded` als er is aangevuld.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/compress`

Accepteert multipart-formuliergegevens met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| mode | string | Nee | `"quality"` | Compressiemodus: `quality`, `targetSize` of `minSize` |
| quality | number | Nee | `80` | Kwaliteitsniveau (1-100). Gebruikt wanneer de modus `quality` is. |
| targetSizeKb | number | Nee | - | Doelbestandsgrootte in kilobytes. Gebruikt wanneer de modus `targetSize` is. |
| minSizeKb | number | Nee | - | Minimale bestandsgrootte in KB (1 KB = 1000 bytes). Vereist wanneer de modus `minSize` is. |

## Voorbeeldverzoek {#example-request}

Comprimeren naar kwaliteit 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Comprimeren naar een doelgrootte van 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Opmerkingen {#notes}

- In de modus `quality` leveren lagere waarden kleinere bestanden op met meer compressieartefacten. Een waarde van 80 is een goede standaard voor webgebruik.
- In de modus `targetSize` voert de engine iteratieve compressie uit om zo dicht mogelijk bij het doel te komen zonder dit te overschrijden. Voor geanimeerde PNG (APNG), die geen kwaliteitsinstelling heeft, verlaagt hij eerst het aantal frames met ongewijzigde totale duur (door vervallen vertragingen bij de behouden frames op te tellen) en verkleint pas daarna de frames; `resizedTo` wordt alleen gerapporteerd wanneer de afmetingen worden verkleind.
- In de modus `minSize` verhoogt de tool het bestand tot minstens `minSizeKb`. Een bestand dat al op of boven de ondergrens ligt, wordt ongewijzigd teruggegeven. Als geen enkele instelling de ondergrens kan halen, mislukt het verzoek met `MIN_SIZE_UNREACHABLE`.
- Het uitvoerformaat komt overeen met het invoerformaat. De compressie wordt toegepast op de eigen codering van het formaat (bijv. JPEG-kwaliteit voor JPEG-bestanden, WebP-kwaliteit voor WebP-bestanden).
- Als de standaardkwaliteit (80) acceptabel is, kun je de parameter `quality` volledig weglaten.

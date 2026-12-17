---
description: "Snijdt studioproductfoto's bij rond het object en verhoogt de belichting per afbeelding, met AI-achtergrondverwijdering voor de uitsnede."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 799dc50c8423
i18n_hash_version: 2
---

# Productfoto-afwerking {#product-photo-finish}

Vindt het object in een studioproductfoto, snijdt eromheen bij met een marge en verhoogt de belichting van elke afbeelding. Het is bedoeld voor alles wat op een effen studioachtergrond is gefotografeerd: de uitsnede volgt het object in plaats van de achtergrond, zodat verloopachtergronden, zachte schaduwen en rekwisieten die de rand van het beeld raken het niet in de war brengen zoals bij Auto Trim van Smart Crop kan gebeuren.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Verwerking:** Asynchroon (geeft 202 terug, vraag `/api/v1/jobs/{jobId}/progress` op voor de status via SSE)

**Modelbundel:** `background-removal` (4-5 GB), vereist voor elke afbeelding

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Afbeeldingsbestand (multipart) |
| margin | integer | Nee | `6` | Ruimte rond het object, als percentage van de objectgrootte, verdeeld over beide zijden (0-50). De standaard laat 3% aan elke kant. Dezelfde betekenis als de marge in de trimmodus van Smart Crop |
| liftStrength | number | Nee | `1` | Vermenigvuldiger voor de belichtingsverhoging (0-2). `0` laat de belichting ongemoeid en `1` is de gekalibreerde regel |
| backdrop | string | Nee | `"keep"` | `keep` laat de oorspronkelijke achtergrond in de uitsnede staan. `color` vlakt het object af op `backgroundColor` |
| backgroundColor | string | Nee | `"#ffffff"` | Zescijferige hex-kleur die wordt gebruikt wanneer `backdrop` `color` is |
| outputFormat | string | Nee | `"png"` | `png`, `jpeg`, `webp` of `avif` |
| quality | integer | Nee | `95` | Uitvoerkwaliteit voor `jpeg`, `webp` en `avif` (1-100). PNG is altijd verliesvrij |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Antwoord {#response}

### Eerste antwoord (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Eindresultaat (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Hoe het werkt {#how-it-works}

1. Achtergrondverwijdering levert een masker op volledige resolutie. Het kader rond elke pixel met een alfawaarde van 40 of hoger is het object. Zachtere pixels, zoals een schaduw, blijven erbuiten.
2. Het kader wordt met `margin` vergroot en uit de originele foto gesneden, zodat de marge echte achtergrond is en geen opgevuld canvas.
3. De mediaan van de rand en de gemiddelde luminantie van het midden worden gemeten op een verkleinde versie.
4. Een gammaverhoging wordt op volledige resolutie toegepast: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Donkere objecten krijgen de sterkste verhoging en helder porselein beweegt nauwelijks. `liftStrength` schaalt hoever gamma van 1 afwijkt.
5. Een achtergrond met een randmediaan onder 60 wordt als zwart behandeld. Die wordt nooit verhoogd. Een kleine zwartpuntverschuiving, een kwart van de weg naar het achtergrondniveau en nooit meer dan 20, verdiept het zwart en behoudt een beetje grijs.
6. Met `backdrop` ingesteld op `color` wordt het object afgevlakt op de gekozen kleur.

## Opmerkingen {#notes}

- Vereist de functiebundel **background-removal**. Geeft `409` terug met code `FEATURE_NOT_INSTALLED` als die niet is geïnstalleerd.
- De taak mislukt met een invoerfout wanneer er geen object in de afbeelding wordt gevonden.
- Geanimeerde GIF-, WebP- en APNG-bestanden en meerpagina-TIFF's worden geweigerd met een `400` en de code `MULTI_FRAME_UNSUPPORTED`, omdat de tool één afbeelding tegelijk afwerkt. Splits het bestand eerst op in losse afbeeldingen.
- Een 16-bits PNG of TIFF blijft 16-bits als het uitvoerformaat PNG is en `backdrop` op `keep` staat. Met een gekleurde achtergrond, of met JPEG-, WebP- of AVIF-uitvoer, is het resultaat 8-bits.
- Alles behalve marge, verhogingssterkte, achtergrond en uitvoerformaat wordt per afbeelding afgeleid. De standaardwaarden zijn gekalibreerd op één set met de hand bewerkte studiofoto's, dus gebruik `liftStrength` naar smaak.

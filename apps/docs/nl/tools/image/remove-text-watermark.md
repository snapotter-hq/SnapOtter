---
description: "Wis tekstwatermerken automatisch uit afbeeldingen, uit vaste gebieden die als voorinstelling zijn opgeslagen of door de tekst met OCR te detecteren, en vul daarna de ruimte op met LaMa-inpainting."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: b371833c2d1f
i18n_hash_version: 2
---

# Tekstwatermerk verwijderen {#remove-text-watermark}

Maakt het wismasker voor je en vult het op met dezelfde LaMa-inpainting die Objectgum gebruikt. Er hoeft niets met de hand te worden geschilderd, dus het werkt voor een hele batch en via de API.

Er zijn twee manieren om aan te geven waar het watermerk staat, en ze kunnen worden gecombineerd:

- **Vaste gebieden.** Een rechthoek, opgegeven als fracties van de afbeelding, zoals de rechterbenedenhoek. Hetzelfde gebied schaalt mee met elk fotoformaat, dus één opgeslagen voorinstelling dekt een leverancier waarvan het watermerk altijd op dezelfde plek staat.
- **Detectie.** OCR vindt de tekst en alleen die tekst wordt gewist. Als er gebieden zijn ingesteld, blijft detectie daarbinnen, zodat productlabels elders in het beeld met rust worden gelaten.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Verwerking:** Asynchroon (geeft 202 terug, vraag `/api/v1/jobs/{jobId}/progress` op voor de status via SSE)

**Modelbundel:** `object-eraser-colorize` (1-2 GB), vereist. De detectors `balanced` en `best` hebben ook het pakket `ocr` nodig. De detector `fast` gebruikt de Tesseract die met de image wordt meegeleverd.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Afbeeldingsbestand (multipart) |
| regions | array | Nee | `[]` | Maximaal 8 rechthoeken `{x, y, width, height}`, elk als fractie van 0 tot 1 van de afbeelding, gemeten vanaf linksboven. Vereist tenzij `detect` aan staat |
| detect | boolean | Nee | `false` | `false` wist de gebieden zoals getekend. `true` vindt tekst met OCR en wist alleen die, binnen de gebieden als die zijn opgegeven |
| sensitivity | integer | Nee | `50` | 0-100. Hoger wist ook tekst waar de detector minder zeker van is. Geldt voor de detector `fast`, die per woord een betrouwbaarheid geeft |
| padding | integer | Nee | `20` | 0-100. Percentage van de hoogte van elk tekstvak dat vóór het wissen aan elke zijde wordt toegevoegd, zodat zachte randen en anti-aliasing worden gedekt |
| detector | string | Nee | `"fast"` | `fast`, `balanced` of `best` |
| language | string | Nee | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` of `ar`. `fast` ondersteunt `en`, `de`, `fr`, `es`, `zh` en `ja` |
| outputFormat | string | Nee | `"png"` | `png`, `jpeg`, `webp` of `avif` |
| quality | integer | Nee | `95` | Uitvoerkwaliteit voor `jpeg`, `webp` en `avif` (1-100). PNG is altijd verliesvrij |

## Voorbeeldverzoek {#example-request}

Een vast watermerk rechtsonder in elke foto:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Detectie beperkt tot de strook onderaan:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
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
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Voorinstellingen en batches {#presets-and-batches}

Op de toolpagina slaat **Voorinstellingen** de gebieden en alle andere instellingen onder een naam op. Omdat gebieden fracties van de afbeelding zijn, past een voorinstelling die op één foto is gemaakt bij elk ander formaat. Voeg meerdere bestanden toe om ze als batch uit te voeren, of roep het eindpunt per bestand aan vanuit een workflow zoals n8n.

## Opmerkingen {#notes}

- Vereist de functiebundel **object-eraser-colorize**. Geeft `409` terug met code `FEATURE_NOT_INSTALLED` als die niet is geïnstalleerd. `balanced` en `best` geven `503` terug als het OCR-pakket ontbreekt.
- Als detectie geen tekst vindt, komt de afbeelding ongewijzigd terug met een `warning` in het resultaat.
- Een gedetecteerd vak telt als binnen een regio wanneer minstens de helft van het oppervlak erbinnen valt. Een woord dat over de rand van de regio loopt, blijft behouden als het grootste deel binnen valt.
- Detectie leest de hele afbeelding één keer en filtert daarna op gebied. Zeer vage of sterk gestileerde watermerken kunnen door OCR worden gemist, dus verlaag voor die gevallen de gevoeligheidsdrempel (verhoog `sensitivity`) of gebruik vaste gebieden.
- Geanimeerde GIF-, WebP- en APNG-bestanden en TIFF-bestanden met meerdere pagina's worden geweigerd met een `400` en de code `MULTI_FRAME_UNSUPPORTED`. Splits het bestand eerst in afzonderlijke afbeeldingen.
- Gebruikt snelle LaMa-inpainting. De diffusiemodus High-Quality van Objectgum wordt hier niet aangeboden.

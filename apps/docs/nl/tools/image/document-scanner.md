---
description: "Zoek de paginarand in een foto, corrigeer het perspectief en sla de pagina op als een platte scan."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 619634d638bc
i18n_hash_version: 2
---

# Document scannen {#document-scanner}

Maak van een telefoonfoto van een pagina een platte scan. De tool zoekt de paginarand, verwijdert het perspectief en geeft de pagina terug als een rechtopstaande rechthoek. U kunt de vier hoeken van de pagina ook zelf instellen.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Accepteert multipart-formuliergegevens met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| corners | array | Nee | - | Vier hoeken van de pagina. Elke hoek is een object `{ "x": number, "y": number }` met waarden van 0 tot 100, als percentages van het beeld. Als u `corners` niet instelt, zoekt de tool de paginarand |
| mode | string | Nee | `"color"` | Uitvoerkleuren: `color`, `grayscale` of `black-white` |
| maxDimension | integer | Nee | `2400` | Langste zijde van de scan, in pixels (400-6000). Een kleinere pagina behoudt haar grootte |

### Modi {#modes}

| Modus | Resultaat |
|------|--------|
| `color` | Behoudt de kleuren van de foto |
| `grayscale` | Zet de pagina om naar grijstinten |
| `black-white` | Zet elke pixel om naar zwart of wit. De tool berekent het afkappunt op basis van de pagina, zodat tekst duidelijk blijft op een grijze of gele achtergrond |

## Voorbeeldverzoek {#example-request}

De paginarand automatisch zoeken:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

De hoeken van de pagina zelf instellen, als percentages van het beeld:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` en `height` zijn de afmetingen van de scan, in pixels.
- `detected` is `true` als de tool de paginarand heeft gevonden. Het is `false` als de tool geen paginarand heeft gevonden, en ook als u `corners` instelt.
- `corners` zijn de hoeken die de tool heeft gebruikt, in de volgorde linksboven, rechtsboven, rechtsonder, linksonder. De waarden zijn fracties van het beeld van 0 tot 1, geen percentages. Vermenigvuldig elke waarde met 100 om ze opnieuw te gebruiken als de instelling `corners`.

## Opmerkingen {#notes}

- Automatische detectie werkt het best als de pagina voor een effen achtergrond met een andere helderheid ligt, bijvoorbeeld een witte pagina op een donkere tafel.
- Als de tool geen paginarand vindt, gebruikt de tool het volledige beeld. Het verzoek mislukt niet, en `detected` is `false`. Stel `corners` zelf in voor een beter resultaat.
- U kunt de vier hoeken in elke volgorde opgeven. De tool zet ze in de volgorde linksboven, rechtsboven, rechtsonder, linksonder.
- De vier hoeken moeten verschillende punten zijn en een convexe vorm maken. Elke zijde moet minstens 2% van het beeld zijn, en de vorm moet minstens 2% van het beeld bedekken. Anders mislukt het verzoek met een `400`-fout.
- De uitvoergrootte volgt uit de paginaranden in de foto. De tool maakt de scan kleiner totdat de langste zijde niet groter is dan `maxDimension`. De tool maakt een scan niet groter.
- Als de scan meer pixels heeft dan [`MAX_RESIZE_OUTPUT_PIXELS`](/nl/guide/configuration#env-max-resize-output-pixels), mislukt het verzoek met een `400`-fout.
- De EXIF-oriëntatie wordt vóór de detectie toegepast, zodat de hoekwaarden verwijzen naar de rechtopstaande foto.
- Transparante gebieden worden wit. Het uitvoerformaat is hetzelfde als het invoerformaat.

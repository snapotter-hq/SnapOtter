---
description: "Snijd een handtekening bij tot de inkt, stel het exacte pixelvak in en houd hem onder een KB-limiet."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: de2a67ec7a75
i18n_hash_version: 2
---

# Handtekening voor formulieren {#signature-for-forms}

Maak van een foto of scan van een handtekening een schone afbeelding op de juiste maat voor een online formulier. De tool zet de scan met een drempelwaarde om in inkt en papier, snijdt de lege marge weg, past de inkt in een vak naar keuze en comprimeert het resultaat onder een groottelimiet.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Accepteert multipart-formuliergegevens met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| width | integer | Nee | `140` | Breedte van het handtekeningvak in pixels |
| height | integer | Nee | `60` | Hoogte van het handtekeningvak in pixels |
| background | string | Nee | `"white"` | `white` behoudt een ondoorzichtige witte achtergrond; `transparent` behoudt alleen de inkt en dwingt PNG-uitvoer af |
| format | string | Nee | `"png"` | `png` of `jpeg`. Een transparante achtergrond geeft altijd PNG |
| maxSizeKb | number | Nee | `10` | Grootste bestandsgrootte die de tool mag teruggeven, in KB (1 KB = 1000 bytes), tot 10240 |
| threshold | integer | Nee | `180` | Snijpunt van 1 tot 254. Pixels die donkerder zijn, tellen als inkt |

### Wat de tool doet {#what-the-tool-does}

- Plat transparantie af op wit, zet de afbeelding om naar grijstinten en past bij `threshold` een drempelwaarde toe.
- Zoekt het inktvak en snijdt het omringende papier weg.
- Past de bijgesneden inkt zonder uit te rekken in het vak van `width` x `height`, zodat de beeldverhouding behouden blijft. De rest van het vak blijft wit of transparant.
- Comprimeert het resultaat onder `maxSizeKb` zonder het vak te verkleinen.

## Voorbeeldverzoek {#example-request}

Een transparante PNG in een vak van 140 x 60, onder 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` meldt het inktvak voordat het in de uitvoer werd ingepast.
- `formatChanged` is `true` wanneer een JPEG-verzoek door een transparante achtergrond naar PNG is gewijzigd.

## Opmerkingen {#notes}

- Als bij `threshold` geen enkele pixel donker genoeg is, mislukt het verzoek met `NO_SIGNATURE_INK`. Verhoog de drempelwaarde of upload een donkerdere scan.
- Als het vak niet onder `maxSizeKb` kan komen zonder te verkleinen, mislukt het verzoek met `TARGET_SIZE_UNREACHABLE`. Verhoog `maxSizeKb` of gebruik een kleiner vak.
- Een `jpeg`-verzoek met `background: "transparent"` geeft PNG en zet `formatChanged` op `true`.

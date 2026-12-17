---
description: "Ta bort textvattenstämplar från bilder automatiskt, från fasta områden som sparats som förinställning eller genom att hitta texten med OCR, och fyll sedan luckan med LaMa-inpainting."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: b305323a075a
i18n_hash_version: 2
---

# Ta bort textvattenstämpel {#remove-text-watermark}

Byggar raderingsmasken åt dig och fyller i den med samma LaMa-inpainting som Objektradering använder. Inget behöver målas för hand, så det fungerar för en hel batch och via API:et.

Det finns två sätt att ange var vattenstämpeln sitter, och de kan kombineras:

- **Fasta områden.** En rektangel angiven som bråkdelar av bilden, till exempel det nedre högra hörnet. Samma område skalas till alla bildstorlekar, så en sparad förinställning räcker för en leverantör vars vattenstämpel alltid sitter på samma ställe.
- **Identifiering.** OCR hittar texten och bara den texten raderas. Om områden är angivna håller sig identifieringen inom dem, vilket gör att den inte rör produktetiketter på andra ställen i bilden.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Bearbetning:** asynkron (returnerar 202, följ status för `/api/v1/jobs/{jobId}/progress` via SSE)

**Modellpaket:** `object-eraser-colorize` (1-2 GB), krävs. Identifieringsmotorerna `balanced` och `best` behöver även paketet `ocr`. Identifieringsmotorn `fast` använder den Tesseract som följer med Docker-avbilden.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Bildfil (multipart) |
| regions | array | Nej | `[]` | Upp till 8 rektanglar `{x, y, width, height}`, var och en som en bråkdel från 0 till 1 av bilden, mätt från det övre vänstra hörnet. Krävs om inte `detect` är på |
| detect | boolean | Nej | `false` | `false` raderar områdena som de ritats. `true` hittar text med OCR och raderar bara den, inom områdena om några är angivna |
| sensitivity | integer | Nej | `50` | 0-100. Högre värden raderar även text som identifieringen är mindre säker på. Gäller identifieringsmotorn `fast`, som anger en tillförlitlighet per ord |
| padding | integer | Nej | `20` | 0-100. Procent av varje textrutas höjd som läggs till på varje sida före radering, så att mjuka kanter och kantutjämning täcks |
| detector | string | Nej | `"fast"` | `fast`, `balanced` eller `best` |
| language | string | Nej | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` eller `ar`. `fast` stöder `en`, `de`, `fr`, `es`, `zh` och `ja` |
| outputFormat | string | Nej | `"png"` | `png`, `jpeg`, `webp` eller `avif` |
| quality | integer | Nej | `95` | Utdatakvalitet för `jpeg`, `webp` och `avif` (1-100). PNG är alltid förlustfritt |

## Exempelanrop {#example-request}

En fast vattenstämpel i det nedre högra hörnet av varje foto:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Identifiering begränsad till den nedre remsan:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Svar {#response}

### Första svar (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Slutresultat (via SSE) {#final-result-via-sse}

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

## Förinställningar och batchar {#presets-and-batches}

På verktygssidan sparar **Förinställningar** områdena och alla andra inställningar under ett namn. Eftersom områden är bråkdelar av bilden passar en förinställning som gjorts på ett foto alla andra storlekar. Lägg till flera filer för att köra dem som en batch, eller anropa endpointen en gång per fil från ett arbetsflöde som n8n.

## Anmärkningar {#notes}

- Kräver funktionspaketet **object-eraser-colorize**. Returnerar `409` med koden `FEATURE_NOT_INSTALLED` om det inte är installerat. `balanced` och `best` returnerar `503` när OCR-paketet saknas.
- När identifieringen inte hittar någon text kommer bilden tillbaka oförändrad med en `warning` i resultatet.
- En identifierad ruta räknas som inom en region när minst hälften av dess yta ligger där. Ett ord som korsar regionens kant behålls om största delen ligger innanför.
- Identifieringen läser hela bilden en gång och filtrerar därefter per område. Mycket svaga eller kraftigt stiliserade vattenstämplar kan missas av OCR, så sänk känslighetströskeln (höj `sensitivity`) eller använd fasta områden för dem.
- Animerade GIF-, WebP- och APNG-filer samt flersidiga TIFF-filer avvisas med `400` och koden `MULTI_FRAME_UNSUPPORTED`. Dela först upp filen i separata bilder.
- Använder snabb LaMa-inpainting. Diffusionsläget High-Quality i Objektradering erbjuds inte här.

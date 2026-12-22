---
description: "Beskär studiofoton av produkter runt objektet och höj exponeringen per bild, med AI-baserad bakgrundsborttagning för beskärningen."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: f47ca4b8dc52
i18n_hash_version: 2
---

# Slutbehandla produktfoto {#product-photo-finish}

Hittar objektet i ett studiofoto av en produkt, beskär runt det med en marginal och höjer exponeringen för varje bild. Verktyget är gjort för allt som fotograferats mot en slät studiobakgrund: beskärningen följer objektet och inte bakgrunden, så gradientbakgrunder, mjuka skuggor och rekvisita som rör vid bildkanten stör den inte på det sätt som Auto Trim i Smart Crop kan göra.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Bearbetning:** asynkron (returnerar 202, följ status via SSE på `/api/v1/jobs/{jobId}/progress`)

**Modellpaket:** `background-removal` (4-5 GB), krävs för varje bild

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Bildfil (multipart) |
| margin | integer | Nej | `6` | Utrymme som lämnas runt objektet, i procent av objektets storlek, fördelat på båda sidor (0-50). Standardvärdet lämnar 3% på varje sida. Samma betydelse som marginalen i trim-läget i Smart Crop |
| liftStrength | number | Nej | `1` | Multiplikator för exponeringshöjningen (0-2). `0` lämnar exponeringen orörd och `1` är den kalibrerade regeln |
| backdrop | string | Nej | `"keep"` | `keep` behåller den ursprungliga bakgrunden i beskärningen. `color` plattar ut objektet på `backgroundColor` |
| backgroundColor | string | Nej | `"#ffffff"` | Sexsiffrig hexfärg som används när `backdrop` är `color` |
| outputFormat | string | Nej | `"png"` | `png`, `jpeg`, `webp` eller `avif` |
| quality | integer | Nej | `95` | Utdatakvalitet för `jpeg`, `webp` och `avif` (1-100). PNG är alltid förlustfritt |

## Exempelanrop {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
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
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Så fungerar det {#how-it-works}

1. Bakgrundsborttagningen ger en mask i full upplösning. Rutan runt varje pixel med alfa på 40 eller mer är objektet. Mjukare pixlar, som en skugga, hamnar utanför.
2. Rutan växer med `margin` och klipps ur originalfotot, så marginalen är riktig bakgrund och inte en utfylld duk.
3. Kantens median och mittens medelluminans mäts på en nedskalad bild.
4. En gammahöjning tillämpas i full upplösning: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Mörka objekt får den starkaste höjningen och ljust porslin rör sig knappt. `liftStrength` skalar hur långt gamma flyttas från 1.
5. En bakgrund med kantmedian under 60 behandlas som svart och höjs aldrig. En liten dragning av svartpunkten, en fjärdedel av vägen till bakgrundsnivån och aldrig mer än 20, fördjupar svärtan men behåller lite grått.
6. När `backdrop` är satt till `color` plattas objektet ut på den valda färgen.

## Anmärkningar {#notes}

- Kräver funktionspaketet **background-removal**. Returnerar `409` med koden `FEATURE_NOT_INSTALLED` om det inte är installerat.
- Jobbet misslyckas med ett indatafel när inget objekt hittas i bilden.
- Animerade GIF-, WebP- och APNG-filer samt flersidiga TIFF-filer avvisas med `400` och koden `MULTI_FRAME_UNSUPPORTED`, eftersom verktyget färdigställer en bild i taget. Dela först upp filen i separata bilder.
- En 16-bitars PNG eller TIFF förblir 16-bitars när utdataformatet är PNG och `backdrop` är `keep`. Med en färgad bakgrund, eller med JPEG-, WebP- eller AVIF-utdata, blir resultatet 8-bitars.
- Allt utom marginal, höjningsstyrka, bakgrund och utdataformat härleds per bild. Standardvärdena kalibrerades mot en uppsättning handredigerade studiofoton, så justera `liftStrength` efter smak.

---
description: "Lägg till textvattenstämplar med konfigurerbar position, opacitet, rotation och plattläggning."
i18n_source_hash: cb3f5ec300c8
i18n_provenance: human
i18n_output_hash: 55fc2bbf30bd
---

# Textvattenstämpel {#text-watermark}

Lägg till ett textvattenstämpelöverlägg på bilder. Stöder enkel placering i hörn/mitt eller plattlagd upprepning över hela bilden, med konfigurerbar teckenstorlek, färg, opacitet och rotation.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/watermark-text`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| text | string | Ja | - | Vattenstämpeltext (1 till 500 tecken) |
| fontSize | number | Nej | `48` | Teckenstorlek i pixlar (8 till 16383) |
| color | string | Nej | `"#000000"` | Textfärg i hex-format (`#RRGGBB`) |
| opacity | number | Nej | `50` | Textopacitet i procent (0 till 100) |
| position | string | Nej | `"center"` | Placering: `center`, `top-left`, `top-right`, `bottom-left`, `bottom-right`, `tiled` |
| rotation | number | Nej | `0` | Textrotationsvinkel i grader (-360 till 360) |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/watermark-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "SAMPLE", "fontSize": 64, "opacity": 30, "position": "center", "rotation": -30}'
```

Plattlagd vattenstämpel över hela bilden:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/watermark-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "DRAFT", "fontSize": 36, "opacity": 20, "position": "tiled", "rotation": -45}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Anteckningar {#notes}

- Vattenstämpeln renderas som SVG-text och komponeras på bilden, vilket bevarar utdatakvaliteten.
- Plattlagt läge fördelar textelement baserat på teckenstorlek (6x horisontellt, 4x vertikalt mellanrum), begränsat till maximalt 500 element.
- För hörnpositioner är utfyllnaden från kanten lika med teckenstorleken.
- Teckensnittet som används är systemets standardteckensnitt utan seriffer.
- XML-specialtecken i texten (`&`, `<`, `>`, `"`, `'`) escapas säkert.
- Utdataformatet matchar indataformatet. HEIC, RAW, PSD och SVG-indata avkodas automatiskt före bearbetning.

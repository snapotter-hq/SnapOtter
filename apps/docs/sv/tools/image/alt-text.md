---
description: "Skapa en alt-text på en mening för en bild med en lokal BLIP-modell."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 5dcb6a79bdfe
i18n_hash_version: 2
---

# AI-alt-text {#ai-alt-text}

Beskriv en bild i en mening som du kan klistra in i ett `alt`-attribut. Bildtexten körs på din server med en lokal Salesforce BLIP-modell, så bilden lämnar aldrig ditt nätverk.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Tar emot multipart-formulärdata med en bild och en valfri `settings`-JSON-sträng.

## Parametrar {#parameters}

| Inställning | Värden | Standard | Effekt |
|-------------|--------|----------|--------|
| `length` | `short`, `medium`, `detailed` | `short` | Begränsar texten till ungefär 80, 140 eller 220 tecken. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutral ger en enkel beskrivning. Beskrivande ber om en fylligare scen. |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Vad du får tillbaka {#what-you-get-back}

Resultatet är en `.txt`-fil med vanlig text och bildtexten. Jobbresultatet innehåller också fälten `caption`, `length`, `style` och `truncated`.

## Anteckningar {#notes}

- Bildtexter skapas av en modell. Granska och redigera texten innan du publicerar den.
- Kräver funktionspaketet `blip-image-captioning`. Utan det svarar rutten `409 FEATURE_NOT_INSTALLED`.
- Den första begäran laddar modellen och kan ta längre tid.
- Animerade bilder beskrivs från den första bildrutan.

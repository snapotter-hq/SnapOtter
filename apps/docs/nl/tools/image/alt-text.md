---
description: "Maak met een lokaal BLIP-model een alt-tekst van één zin voor een afbeelding."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: e20e93d6142a
i18n_hash_version: 2
---

# AI-alt-tekst {#ai-alt-text}

Beschrijf een afbeelding in één zin die je in een `alt`-attribuut kunt plakken. Het bijschrift draait op je server met een lokaal Salesforce BLIP-model, dus de afbeelding verlaat je netwerk niet.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Accepteert multipart-formuliergegevens met één afbeelding en een optionele `settings`-JSON-tekenreeks.

## Parameters {#parameters}

| Instelling | Waarden | Standaard | Effect |
|------------|---------|-----------|--------|
| `length` | `short`, `medium`, `detailed` | `short` | Beperkt de tekst tot ongeveer 80, 140 of 220 tekens. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutraal geeft een eenvoudige beschrijving. Beschrijvend vraagt om een voller beeld. |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Wat je terugkrijgt {#what-you-get-back}

Het resultaat is een `.txt`-bestand met platte tekst en het bijschrift. Het taakresultaat bevat ook de velden `caption`, `length`, `style` en `truncated`.

## Opmerkingen {#notes}

- Bijschriften komen van een model. Controleer en bewerk de tekst voordat je die publiceert.
- Vereist de functiebundel `blip-image-captioning`. Zonder die bundel antwoordt de route met `409 FEATURE_NOT_INSTALLED`.
- Het eerste verzoek laadt het model en kan langer duren.
- Geanimeerde afbeeldingen worden beschreven vanaf het eerste frame.

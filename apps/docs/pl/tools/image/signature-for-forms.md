---
description: "Przytnij podpis do samego tuszu, ustaw dokładne pole w pikselach i zmieść go poniżej limitu w KB."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 97b4c03f11b2
i18n_hash_version: 2
---

# Podpis do formularzy {#signature-for-forms}

Zamień zdjęcie lub skan podpisu w czysty obraz o właściwym rozmiarze do formularza online. Narzędzie progowuje skan na tusz i papier, przycina puste marginesy, wpasowuje tusz w wybrane przez Ciebie pole i kompresuje wynik poniżej limitu rozmiaru.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Przyjmuje dane formularza multipart z plikiem obrazu oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| width | integer | Nie | `140` | Szerokość pola podpisu w pikselach |
| height | integer | Nie | `60` | Wysokość pola podpisu w pikselach |
| background | string | Nie | `"white"` | `white` zachowuje nieprzezroczyste białe tło; `transparent` zachowuje tylko tusz i wymusza wynik w PNG |
| format | string | Nie | `"png"` | `png` lub `jpeg`. Przezroczyste tło zawsze daje PNG |
| maxSizeKb | number | Nie | `10` | Największy rozmiar pliku, jaki narzędzie może zwrócić, w KB (1 KB = 1000 bajtów), do 10240 |
| threshold | integer | Nie | `180` | Punkt odcięcia od 1 do 254. Piksele ciemniejsze niż ta wartość liczą się jako tusz |

### Co robi narzędzie {#what-the-tool-does}

- Spłaszcza przezroczystość na biel, konwertuje obraz do skali szarości i progowuje go przy `threshold`.
- Znajduje pole tuszu i przycina otaczający papier.
- Wpasowuje przycięty tusz w pole `width` x `height` bez rozciągania, więc proporcje zostają zachowane. Reszta pola pozostaje biała lub przezroczysta.
- Kompresuje wynik poniżej `maxSizeKb` bez zmniejszania pola.

## Przykładowe żądanie {#example-request}

Przezroczysty PNG w polu 140 x 60, poniżej 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Przykładowa odpowiedź {#example-response}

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

- `trimmedTo` podaje pole tuszu przed wpasowaniem go w wynik.
- `formatChanged` ma wartość `true`, gdy żądanie JPEG zostało zmienione na PNG z powodu przezroczystego tła.

## Uwagi {#notes}

- Jeśli żaden piksel nie jest wystarczająco ciemny przy `threshold`, żądanie kończy się błędem `NO_SIGNATURE_INK`. Podnieś próg lub prześlij ciemniejszy skan.
- Jeśli pole nie zmieści się poniżej `maxSizeKb` bez zmniejszenia, żądanie kończy się błędem `TARGET_SIZE_UNREACHABLE`. Zwiększ `maxSizeKb` lub użyj mniejszego pola.
- Żądanie `jpeg` z `background: "transparent"` zwraca PNG i ustawia `formatChanged` na `true`.

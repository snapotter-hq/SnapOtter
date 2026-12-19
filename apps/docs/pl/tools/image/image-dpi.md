---
description: "Ustaw lub sprawdź rozdzielczość druku (DPI) obrazu."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 07c9eea2170a
i18n_hash_version: 2
---

# Ustaw DPI obrazu {#image-dpi}

Ustaw rozdzielczość druku zapisaną w obrazie albo przepróbkuj jego piksele, aby zachował ten sam rozmiar fizyczny przy nowej rozdzielczości. Odpowiedź podaje też gęstość, jaką plik miał przed zmianą.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Przyjmuje dane formularza multipart z plikiem obrazu oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| dpi | integer | Nie | `300` | Rozdzielczość druku w punktach na cal (1-2400) |
| mode | string | Nie | `"metadataOnly"` | `metadataOnly` zmienia tylko znacznik; `resample` skaluje piksele, tak aby rozmiar wydruku pozostał taki sam |

### Tryby {#modes}

- `metadataOnly` zapisuje nowy znacznik gęstości i nie rusza żadnego piksela. Rozmiar wydruku się zmienia, a liczba pikseli nie.
- `resample` skaluje piksele, aby zachować rozmiar fizyczny przy nowej rozdzielczości. Jeśli wejście nie ma gęstości, nie ma rozmiaru fizycznego do zachowania, więc narzędzie zapisuje znacznik bez przepróbkowania.

JPEG 3000 x 2000 ze znacznikiem 72 DPI drukuje się w rozmiarze 41.7 x 27.8 cala. Przepróbkowanie go do 300 DPI wymagałoby 12,500 x 8,333 pikseli, co przekracza limit 67,108,864 pikseli, więc przydatny kierunek to zmniejszanie. Przepróbkowanie tego pliku do 36 DPI daje 1,500 x 1,000 pikseli i zachowuje ten sam rozmiar wydruku.

PNG, JPEG i TIFF przechowują gęstość. WebP, GIF, AVIF i JXL po cichu pomijają tę wartość, więc narzędzie odrzuca je z kodem `DPI_UNSUPPORTED_FORMAT`.

Wielostronicowy TIFF zachowuje wszystkie strony w trybie `metadataOnly`. `resample` jest odrzucany dla stosu stron, ponieważ znacznik gęstości jest globalny, a żądanie kończy się błędem `INVALID_SETTINGS`.

Animowany APNG jest odrzucany, ponieważ zmiana jego gęstości spłaszczyłaby animację do jednej klatki. Najpierw przekonwertuj go na statyczny PNG.

## Przykładowe żądanie {#example-request}

Ustaw znacznik na 300 DPI bez zmiany pikseli:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` ma wartość `null`, gdy wejście nie miało gęstości.
- `resampled` ma wartość `true` tylko wtedy, gdy `mode` miało wartość `resample` i piksele zostały przeskalowane.

## Uwagi {#notes}

- `metadataOnly` to bezpieczna wartość domyślna: nigdy nie zmienia pikseli i nigdy nie kompresuje obrazu ponownie.
- Przepróbkowanie uwzględnia też limit 16,383 pikseli na bok oraz limit pikseli wyniku i kończy się błędem `RESULT_TOO_LARGE`, gdy przeskalowany obraz przekroczyłby któryś z nich.
- Maksymalna gęstość to 2400 DPI.
- Wynik zachowuje format wejściowy.

---
description: "Wyodrębnij obrazy osadzone w PDF w ich natywnej rozdzielczości."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 66af62fcbaab
i18n_hash_version: 2
---

# Wyodrębnij obrazy z PDF {#extract-pdf-images}

Wyciągnij obiekty obrazów zapisane w PDF jako osobne pliki obrazów, w rozdzielczości, w jakiej wydawca je osadził. To inne narzędzie niż [PDF na obraz](/pl/tools/pdf/pdf-to-image): tamto rasteryzuje całe strony w wybranym DPI, a to zwraca oryginalne obrazy i zostawia układ strony.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Przyjmuje dane formularza multipart z plikiem PDF i opcjonalnym polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| pages | string | Nie | `"all"` | Strony do odczytu: `all` lub lista, np. `1-3, 5, 8-10` |
| minSize | integer | Nie | `0` | Pomija obrazy węższe lub niższe niż ta liczba pikseli (0-16383). 0 zachowuje każdy rozmiar |
| format | string | Nie | `"original"` | `original` zachowuje bajty zapisane w PDF. `png` lub `jpg` ponownie koduje każdy obraz |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Uwagi {#notes}

- Jeden obraz to w pliku często kilka obiektów obrazu, bo miękka maska (przezroczystość) jest drugim obiektem. Maski są scalane z kanałem alfa obrazu, więc każdy widoczny obraz wychodzi raz.
- Obraz umieszczony na kilku stronach jest wyodrębniany raz. `duplicates` liczy pominięte powtórzenia.
- `original` zachowuje bajty wydawcy, gdy są użyteczne same w sobie. Strumienie CMYK, kolor indeksowany, miękkie maski i formaty strumieni, których przeglądarka nie otworzy, są dekodowane i zapisywane jako PNG.
- Wynikiem jest ZIP, gdy wyodrębniono więcej niż jeden obraz. Pojedynczy obraz wraca jako ten plik obrazu.
- Każdy obraz jest ograniczony do 100 megapikseli, a przebieg kończy się przy 1000 obrazach lub 512 MB danych obrazu.
- To narzędzie wymaga PyMuPDF w obrazie serwera. Jest w oficjalnym obrazie, a API odpowiada `503 ENGINE_UNAVAILABLE`, gdy własna kompilacja go pominie.

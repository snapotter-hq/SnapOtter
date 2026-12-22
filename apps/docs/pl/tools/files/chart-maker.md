---
description: "Tworzy wykresy słupkowe, liniowe lub kołowe z danych CSV lub JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: e4a0d5b7f29a
i18n_hash_version: 2
---

# Kreator wykresów {#chart-maker}

Tworzy wykresy słupkowe, liniowe lub kołowe z danych CSV lub JSON. Zwraca obraz PNG z wyrenderowanym wykresem.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Przyjmuje dane formularza multipart z plikiem CSV lub JSON oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| kind | string | Nie | `"bar"` | Typ wykresu: `bar`, `line`, `pie` |
| title | string | Nie | - | Tytuł wykresu (maks. 120 znaków) |
| width | integer | Nie | `960` | Szerokość wykresu w pikselach (320-2048) |
| height | integer | Nie | `540` | Wysokość wykresu w pikselach (240-1536) |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Uwagi {#notes}

- Prześlij plik `.csv` lub `.json`. Format danych jest odczytywany z zawartości pliku, więc plik CSV o nazwie `.json` nadal zostanie przetworzony.
- Kolumna wartości to skrajna prawa kolumna zawierająca liczby w więcej niż połowie wierszy. Skrajna prawa kolumna z wartościami ujemnymi jest pomijana, ponieważ wartości wykresu nie mogą być ujemne.
- Kolumna etykiet to skrajna lewa kolumna, która nie zawiera liczb w więcej niż połowie wierszy.
- Gdy każda kolumna jest liczbowa, pierwsza kolumna służy do etykiet, a ostatnia do wartości.
- Pojedyncza kolumna liczb jest rysowana z wierszami ponumerowanymi 1, 2, 3.
- Pierwszy wiersz jest traktowany jako nagłówek, gdy żadna z jego komórek nie jest liczbą.
- Wejście JSON może być tablicą obiektów (`label` i `value`, jeśli są obecne, w przeciwnym razie kolumny są wykrywane jak w CSV), obiektem od nazwy do liczby albo tablicą opakowaną w jedną właściwość, taką jak `{"data": [...]}`.
- Liczby zapisane do wyświetlania, takie jak `"1,200"` i `$40`, są odczytywane jako liczby.
- Domyślnie do 100 punktów danych, zwiększane przez `MAX_CHART_DATA_POINTS` (0 usuwa limit). Wszystkie wartości muszą być zerowe lub większe.
- Wynikiem jest zawsze obraz PNG, niezależnie od formatu wejściowego.

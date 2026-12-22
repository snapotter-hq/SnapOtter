---
description: "Konwertuje między CSV a JSON w obu kierunkach."
i18n_source_hash: 5b24abf5e9d2
i18n_provenance: human
i18n_output_hash: e07a8b158fcd
---

# CSV na JSON {#csv-to-json}

Konwertuje między formatami CSV a JSON w obu kierunkach. Prześlij plik CSV lub TSV, aby otrzymać tablicę obiektów JSON, albo prześlij JSON (tablicę obiektów lub obiekt, który ją zawiera), aby otrzymać plik CSV.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/files/csv-json`

Przyjmuje dane formularza multipart z plikiem CSV, TSV lub JSON oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| pretty | boolean | Nie | `true` | Formatuje wynik JSON z wcięciami dla czytelności |

## Przykładowe żądanie {#example-request}

CSV na JSON:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.csv" \
  -F 'settings={"pretty": true}'
```

JSON na CSV:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.json" \
  -F 'settings={}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/users.json",
  "originalSize": 1500,
  "processedSize": 2200
}
```

## Uwagi {#notes}

- Kierunek konwersji jest automatycznie wykrywany na podstawie rozszerzenia pliku wejściowego: `.csv` lub `.tsv` tworzy `.json`, a `.json` tworzy `.csv`.
- Parametr `pretty` wpływa tylko na wynik JSON. Ustawiony na `false` powoduje, że wynikiem jest zwarty jednowierszowy ciąg JSON.
- Wejście JSON może być tablicą obiektów, obiektem z jednym kluczem zawierającym taką tablicę (np. `{"data": [...]}`) albo płaskim obiektem z wartościami skalarnymi. Każdy obiekt staje się wierszem, a każdy klucz nagłówkiem kolumny. Płaski obiekt daje tabelę o dwóch kolumnach `key,value`. Obiekty z kilkoma kluczami najwyższego poziomu oraz puste tablice są odrzucane.
- Pliki TSV (wartości rozdzielane tabulatorami) są obsługiwane obok CSV.

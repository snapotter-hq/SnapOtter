---
description: "Rozmieść wiele stron PDF na jednym arkuszu (2-up, 4-up itd.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 9818d581ab59
i18n_hash_version: 2
---

# Strony na arkusz (N-up) {#n-up-pdf}

Rozmieść wiele stron na jednym arkuszu, aby oszczędzać papier podczas drukowania, na przykład w układach 2-up lub 4-up.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Przyjmuje dane formularza multipart z plikiem PDF oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| perSheet | integer | Nie | `2` | Stron na arkusz: `2`, `3`, `4`, `8`, `9`, `12` lub `16` |
| border | boolean | Nie | `true` | Rysuje obramowanie wokół każdej strony. Ustaw na `false`, aby drukować bez linii między stronami |
| margin | number | Nie | `0` | Odstęp wokół każdej rozmieszczonej strony w punktach (0-72). `0` zachowuje domyślny układ |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Uwagi {#notes}

- Strony są rozmieszczane w kolejności czytania (od lewej do prawej, z góry na dół).
- Rozmiar strony wynikowej odpowiada oryginałowi; poszczególne strony są skalowane w dół, aby zmieścić się w siatce.
- Dokument 20-stronicowy z `perSheet: 4` daje wynik 5-stronicowy.
- Ustaw `"border": false`, aby pominąć ramkę wokół każdej rozmieszczonej strony.
- `margin` dodaje odstęp wokół każdej strony na arkuszu, w punktach. Jeden punkt to 1/72 cala, więc `18` zostawia przerwę o szerokości ćwierć cala. Wartość jest ograniczona do 72 punktów.

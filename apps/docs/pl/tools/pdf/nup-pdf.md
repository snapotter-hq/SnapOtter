---
description: "Rozmieść wiele stron PDF na jednym arkuszu (2-up, 4-up itd.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: f9d4ed12c4fb
i18n_hash_version: 2
---

# Strony na arkusz (N-up) {#n-up-pdf}

Rozmieść wiele stron na jednym arkuszu, aby oszczędzać papier podczas drukowania, na przykład w układach 2-up lub 4-up.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Przyjmuje dane formularza multipart z plikiem PDF oraz polem JSON `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| perSheet | integer | No | `2` | Stron na arkusz: `2`, `3`, `4`, `8`, `9`, `12` lub `16` |
| border | boolean | No | `true` | Rysuje obramowanie wokół każdej strony. Ustaw na `false`, aby drukować bez linii między stronami |
| margin | number | Nie | `0` | Odstęp wokół każdej rozmieszczonej strony w punktach (0-72). `0` zachowuje domyślny układ |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Notes {#notes}

- Strony są rozmieszczane w kolejności czytania (od lewej do prawej, z góry na dół).
- Rozmiar strony wynikowej odpowiada oryginałowi; poszczególne strony są skalowane w dół, aby zmieścić się w siatce.
- Dokument 20-stronicowy z `perSheet: 4` daje wynik 5-stronicowy.
- Ustaw `"border": false`, aby pominąć ramkę wokół każdej rozmieszczonej strony.
- `margin` dodaje odstęp wokół każdej strony na arkuszu, w punktach. Jeden punkt to 1/72 cala, więc `18` zostawia przerwę o szerokości ćwierć cala. Wartość jest ograniczona do 72 punktów.

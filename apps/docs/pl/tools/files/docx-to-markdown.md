---
description: "Konwertuje dokument Word na Markdown, a obrazy trafiają do folderu media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 55f938c0c278
i18n_hash_version: 2
---

# Word na Markdown {#word-to-markdown}

Zamień dokument Word (DOCX) na Markdown, który możesz trzymać w wiki, serwisie dokumentacji albo repozytorium Git.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Przyjmuje dane formularza multipart z plikiem `.docx`.

## Parametry {#parameters}

To narzędzie nie ma konfigurowalnych parametrów. Prześlij dokument Word i otrzymaj Markdown.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Co otrzymujesz {#what-you-get-back}

Dokument bez obrazów wraca jako jeden plik `.md`. Dokument z obrazami wraca jako `.zip` zawierający `<name>.md` i folder `media/`. Linki do obrazów w Markdown są względne, więc trzymaj folder obok pliku.

Nagłówki, listy, pogrubienie, kursywa, linki, bloki kodu i tabele trafiają do Markdown. Konwersja działa na serwerze w Pandoc.

## Uwagi {#notes}

- Akceptowany format wejściowy: `.docx`.
- Uszkodzony lub nieczytelny DOCX jest odrzucany z `400` i kodem `DOCUMENT_UNREADABLE` zamiast zwracać pusty plik.
- W drugą stronę [Markdown na Word](./markdown-to-docx) czyta pliki `.md`.
- [PDF na Markdown](../pdf/pdf-to-markdown) robi to samo dla PDF-ów.

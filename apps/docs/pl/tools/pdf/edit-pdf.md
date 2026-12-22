---
description: "Edytuj PDF w przeglądarce lub przez API: zmieniaj tekst, dodawaj adnotacje, wypełniaj formularze, podpisuj, redaguj i zmieniaj kolejność stron."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: d2a68335b4b9
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Pełnoprawny edytor PDF. W aplikacji webowej otwiera się pod adresem `/pdf-editor` i obejmuje edycję istniejącego tekstu, dodawanie tekstu i obrazów, adnotacje i komentarze, wypełnianie i budowanie formularzy, podpisy wizualne i certyfikatem, redakcję, zarządzanie stronami, zakładki, metadane, nagłówki, stopki, numery Batesa, znaki wodne, opcje eksportu oraz porównywanie dwóch plików PDF. Wszystkie funkcje, skróty klawiszowe i limity opisuje [przewodnik po PDF Editor](/pl/guide/pdf-editor).

Każdy zapis jest budowany na serwerze z dokumentu edycji, więc pobrany plik PDF nigdy nie pochodzi z przeglądarki.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Przyjmuje dane formularza multipart. To trasa niestandardowa: zmiany trafiają do pola JSON `ops` zamiast standardowego pola `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| ops | ciąg JSON lub część pliku | Tak | - | Dokument edycji (wersja 1). Gdy przekracza 1 MB, wyślij go jako część pliku |
| sessionId | string | Jedno z `sessionId` lub `file` | - | Sesja edytora utworzona przez `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | Jedno z `sessionId` lub `file` | - | Plik PDF do jednorazowej edycji, bez sesji. Zmiany wymagające dodanych obrazów, plików PDF lub certyfikatów wymagają sesji |
| password | string | Nie | - | Hasło do otwarcia zaszyfrowanego `file` |
| clientJobId | string | Nie | - | Opcjonalny identyfikator do śledzenia postępu przez SSE |
| fileId | string | Nie | - | Opcjonalny identyfikator pliku z biblioteki, do którego zapisać edytowany wynik |
| saveMode | string | Nie | - | `new` lub `overwrite`, używane z `fileId` |

Trasy sesji, pełny schemat dokumentu edycji i przykład znajdują się w [dokumentacji REST API](/pl/api/rest#pdf-editor).

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Zapis, który nie zmieści się w synchronicznym oknie oczekiwania, zwraca `202` z `jobId` i `progressUrl`. Połącz się z `/api/v1/jobs/<jobId>/progress` i odczytaj te same pola z wyniku ukończenia.

## Uwagi {#notes}

- Akceptowany format wejściowy: `.pdf`.
- `warnings` wymienia rzeczy, których zapis nie mógł wykonać dokładnie, na przykład zastąpienie czcionki albo istniejący podpis cyfrowy unieważniony przez zmiany. Każde ostrzeżenie ma `code`, `objectId`, którego dotyczy, i komunikat.
- Limity (strony, obiekty, rozmiar dokumentu edycji, dodane pliki, otwarte sesje) pochodzą ze zmiennych `PDF_EDITOR_*` w [Konfiguracji](/pl/guide/configuration#processing-limits).

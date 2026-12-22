---
description: "Usuń ochronę arkusza i skoroszytu z plików Office lub odszyfruj plik znanym hasłem."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: dafbeb1d7943
i18n_hash_version: 2
---

# Odblokuj plik Office {#unlock-office}

Usuń ochronę arkusza i skoroszytu z pliku Excel albo odszyfruj plik .xlsx, .docx lub .pptx, gdy znasz jego hasło.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Przyjmuje dane formularza multipart z plikiem Office i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| password | string | Nie | - | Hasło do odszyfrowania zaszyfrowanego pliku (1-256 znaków) |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Uwagi {#notes}

- Ochrona arkusza i skoroszytu nie jest szyfrowaniem. Pozostaw hasło puste, aby usunąć ją bez hasła.
- W przypadku pliku zaszyfrowanego hasłem otwarcia podaj to hasło w polu ustawień.
- Usuwane są tylko elementy ochrony. Wartości, formuły, style i relacje pozostają bez zmian.
- Błędne hasło zwraca błąd 400 i nie tworzy pliku wyjściowego.
- Starsze pliki .xls, .doc i .ppt używają innego formatu binarnego i nie są obsługiwane.

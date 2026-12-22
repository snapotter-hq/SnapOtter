---
description: "Wypełnij pola formularza PDF i spłaszcz wynik."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: de23fa61b70f
i18n_hash_version: 2
---

# Wypełnij formularz PDF {#fill-pdf-form}

Wpisz wartości w pola AcroForm dokumentu PDF i domyślnie wtop je w stronę, aby pobrany plik nie był już edytowalnym formularzem.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Przyjmuje dane formularza multipart z plikiem PDF i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagane | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| fields | object | Nie | `{}` | Nazwa pola i wartość. Klucze to nazwy pól AcroForm formularza, każda do 500 znaków, a mapa zawiera najwyżej 200 wpisów. |
| flatten | boolean | Nie | `true` | Wtapia wypełnione widżety w zawartość strony. Ustaw `false`, aby zachować edytowalny formularz. |

### Typy pól {#field-values}

| Typ pola | Wartość |
|------------|-------|
| Tekst i tekst wielowierszowy | ciąg do 20 000 znaków |
| Pole wyboru | wartość logiczna (`true` zaznacza je) |
| Grupa przycisków opcji | ciąg z nazwą wybranej opcji, np. `"Yes"` |
| Pole kombi | ciąg z nazwą wybranej opcji |
| Pole listy | ciąg lub tablica ciągów dla listy wielokrotnego wyboru (do 100 wartości, każda do 2 000 znaków) |

Nazwy pochodzą z samego PDF-a. Nazwa wspólna dla wielu widżetów obejmuje całą grupę: grupa przycisków opcji przyjmuje opcję, której stan aktywny podasz, a pole powtórzone na kilku stronach jest wypełniane na każdej z nich. Pole oznaczone w dokumencie jako tylko do odczytu pozostaje bez zmian i jest wymienione w `readOnly`. Żądana nazwa, dla której dokument nie ma widżetu, jest wymieniona w `unmatched`. Pól podpisu nie można wypełnić, więc żądana nazwa podpisu jest ignorowana i zgłaszana jako niedopasowana.

Aplikacja internetowa odczytuje te same nazwy po przesłaniu PDF-a: wyświetla każde pole, pozostawia pola tylko do odczytu wyłączone, pomija podpisy i wysyła edytowalne wartości jako `fields`.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Uwagi {#notes}

- Akceptowany format danych wejściowych: `.pdf`.
- To szybkie (synchroniczne) narzędzie, które od razu zwraca wynik.
- `flatten` domyślnie ma wartość `true`. Wtopione wartości pozostają widoczne jako tekst statyczny, a plik wyjściowy nie ma interaktywnych pól. Przy `flatten: false` wartości pozostają edytowalne w czytniku PDF.
- `filled` liczy nazwy pól ustawione przez żądanie. `unmatched` i `readOnly` wymieniają żądane nazwy, które nie zostały zapisane.
- Formularze XFA to inny format i nie można ich tu wypełnić; żądanie kończy się błędem `XFA_FORM_UNSUPPORTED`.
- PDF bez pól do wypełnienia, w tym skan bez warstwy tekstowej, kończy się błędem `NO_FORM_FIELDS`.
- Wypełnianie wymaga PyMuPDF. Gdy nie jest zainstalowany, żądanie kończy się błędem `ENGINE_UNAVAILABLE` (503).

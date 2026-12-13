---
description: "Utwórz jednym zdaniem tekst alternatywny dla obrazu lokalnym modelem BLIP."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: dcbbeddc3540
i18n_hash_version: 2
---

# Tekst alternatywny AI {#ai-alt-text}

Opisz obraz w jednym zdaniu, które wkleisz do atrybutu `alt`. Opis powstaje na Twoim serwerze z lokalnym modelem Salesforce BLIP, więc obraz nie opuszcza Twojej sieci.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Przyjmuje dane formularza multipart z jednym obrazem i opcjonalnym ciągiem JSON `settings`.

## Parametry {#parameters}

| Ustawienie | Wartości | Domyślnie | Efekt |
|------------|----------|-----------|-------|
| `length` | `short`, `medium`, `detailed` | `short` | Ogranicza opis do około 80, 140 lub 220 znaków. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutralny daje proste opisanie. Opisowy prosi o bogatszą scenę. |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Co otrzymujesz {#what-you-get-back}

Wynikiem jest plik `.txt` ze zwykłym tekstem i opisem. Wynik zadania zawiera też pola `caption`, `length`, `style` i `truncated`.

## Uwagi {#notes}

- Opisy generuje model. Sprawdź i popraw tekst przed publikacją.
- Wymaga pakietu `blip-image-captioning`. Bez niego trasa zwraca `409 FEATURE_NOT_INSTALLED`.
- Pierwsze żądanie ładuje model i może potrwać dłużej.
- Obrazy animowane są opisywane na podstawie pierwszej klatki.

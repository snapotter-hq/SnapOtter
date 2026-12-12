---
description: "Zmniejsz rozmiar pliku obrazu według poziomu jakości lub do docelowego rozmiaru pliku."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 98c1ba644567
i18n_hash_version: 2
---

# Kompresuj obraz {#compress}

Zmniejsz rozmiar pliku obrazu, określając poziom jakości lub docelowy rozmiar pliku w kilobajtach. Narzędzie wykorzystuje iteracyjne wyszukiwanie binarne, aby dokładnie trafić w docelowy rozmiar.

Docelowe rozmiary liczą 1 KB jako 1000 bajtów, tak jak robią to formularze wysyłania, więc cel 20 KB nigdy nie zwraca więcej niż 20 000 bajtów. W formatach z ustawieniem jakości narzędzie najpierw obniża jakość, a następnie zmniejsza obraz krok po kroku, podając końcową szerokość i wysokość w `resizedTo`. Animowany PNG (APNG) nie ma ustawienia jakości, więc tryb rozmiaru docelowego najpierw zachowuje mniej klatek (doliczając opóźnienia pominiętych klatek do zachowanych, aby łączny czas trwania pozostał bez zmian), a dopiero potem zmniejsza klatki; GIF również nie ma ustawienia jakości i jest zmniejszany bezpośrednio. Jeśli nawet najmniejszy krok nie pozwoli osiągnąć celu, żądanie kończy się niepowodzeniem z komunikatem, który to wyjaśnia.

Tryb minimalnego rozmiaru działa w drugą stronę. Niektóre formularze wysyłania odrzucają zbyt mały plik. Ustaw `mode` na `minSize`, a `minSizeKb` na dolną granicę: narzędzie zachowuje plik, który już ją przekracza, następnie podnosi jakość, potem powiększa obraz w granicach limitów wymiarów, a na końcu dopełnia JPEG segmentem komentarza. Odpowiedź zawiera `minSizeAlreadyAbove`, gdy wejście było już wystarczająco duże, `minSizeUpscaledTo`, gdy obraz powiększono, oraz `minSizePadded`, gdy plik dopełniono.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/compress`

Przyjmuje dane formularza multipart z plikiem obrazu oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| mode | string | Nie | `"quality"` | Tryb kompresji: `quality`, `targetSize` lub `minSize` |
| quality | number | Nie | `80` | Poziom jakości (1-100). Używany, gdy tryb to `quality`. |
| targetSizeKb | number | Nie | - | Docelowy rozmiar pliku w kilobajtach. Używany, gdy tryb to `targetSize`. |
| minSizeKb | number | Nie | - | Minimalny rozmiar pliku w KB (1 KB = 1000 bajtów). Wymagany, gdy tryb to `minSize`. |

## Przykładowe żądanie {#example-request}

Kompresja do jakości 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Kompresja do docelowego rozmiaru 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Uwagi {#notes}

- W trybie `quality` niższe wartości dają mniejsze pliki z większą liczbą artefaktów kompresji. Wartość 80 to dobra wartość domyślna do zastosowań webowych.
- W trybie `targetSize` silnik wykonuje iteracyjną kompresję, aby zbliżyć się do celu jak najbardziej bez jego przekroczenia. W przypadku animowanego PNG (APNG), który nie ma ustawienia jakości, najpierw zmniejsza liczbę klatek przy niezmienionym całkowitym czasie trwania (doliczając opóźnienia odrzuconych klatek do zachowanych), a dopiero potem zmniejsza klatki; pole `resizedTo` pojawia się wyłącznie wtedy, gdy zmniejszono wymiary.
- W trybie `minSize` narzędzie podnosi rozmiar pliku do co najmniej `minSizeKb`. Plik, który już osiąga minimum lub je przekracza, jest zwracany bez zmian. Jeśli żadne ustawienie nie pozwala osiągnąć minimum, żądanie kończy się błędem `MIN_SIZE_UNREACHABLE`.
- Format wyjściowy odpowiada formatowi wejściowemu. Kompresja dotyczy natywnego kodowania danego formatu (np. jakość JPEG dla plików JPEG, jakość WebP dla plików WebP).
- Jeśli domyślna jakość (80) jest akceptowalna, możesz całkowicie pominąć parametr `quality`.

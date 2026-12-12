---
description: "Zmieniaj rozmiar obrazów w pikselach, procentowo, według rozmiaru fizycznego przy wybranej wartości DPI lub z trybami dopasowania."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 04648cbd4dbc
i18n_hash_version: 2
---

# Zmień rozmiar obrazu {#resize}

Zmieniaj rozmiar obrazów, podając dokładne wymiary w pikselach, rozmiar fizyczny w centymetrach, milimetrach lub calach przy wybranej wartości DPI, procentowy współczynnik skali lub tryb dopasowania kontrolujący, jak obraz dostosowuje się do wymiarów docelowych.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Przyjmuje dane formularza multipart z plikiem obrazu i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| width | number | Nie | - | Docelowa szerokość w pikselach, gdy `unit` ma wartość `px` (maks. 16383), albo rozmiar fizyczny w wybranej jednostce |
| height | number | Nie | - | Docelowa wysokość w pikselach, gdy `unit` ma wartość `px` (maks. 16383), albo rozmiar fizyczny w wybranej jednostce |
| unit | string | Nie | `"px"` | Jednostka dla `width` i `height`: `px`, `cm`, `mm` lub `in`. Jednostki fizyczne są przeliczane na piksele przy `dpi` i nie można ich łączyć z `percentage` ani `preset` |
| dpi | integer | Nie | `300` | Rozdzielczość druku używana do przeliczania jednostek fizycznych i zapisywana w pliku wyjściowym, od 1 do 2400 |
| fit | string | Nie | `"contain"` | Jak obraz dopasowuje się do wymiarów: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Nie | `false` | Zapobiegaj powiększaniu, jeśli obraz jest mniejszy niż cel |
| percentage | number | Nie | - | Skaluj procentowo (np. 50 dla połowy rozmiaru) |
| preset | string | Nie | - | Identyfikator płótna mediów społecznościowych z listy poniżej. Ustawia szerokość i wysokość, a `fit` domyślnie ustawia na `cover` |
| background | string | Nie | - | Sześciocyfrowy kolor wypełnienia w formacie hex dla `fit: "contain"` (np. `"#ffffff"`). Bez niego formaty z kanałem alfa pozostają przezroczyste, a JPEG jest dopełniany czernią |

Musi być podany przynajmniej jeden z: `width`, `height`, `percentage` lub `preset`. Ustawienie wstępne określa rozmiar, więc nie wysyłaj go razem z `width`, `height` ani `percentage`.

### Tryby dopasowania {#fit-modes}

- **contain** - Zmień rozmiar tak, aby zmieścić się w wymiarach, zachowując proporcje (może pozostawić puste miejsce)
- **cover** - Zmień rozmiar tak, aby pokryć wymiary, zachowując proporcje (może kadrować)
- **fill** - Rozciągnij dokładnie do wymiarów (ignoruje proporcje)
- **inside** - Jak `contain`, ale tylko zmniejsza, nigdy nie powiększa
- **outside** - Jak `cover`, ale tylko zmniejsza, nigdy nie powiększa

### Ustawienia wstępne mediów społecznościowych {#social-media-presets}

`preset` wskazuje płótno platformy i podaje jego dokładną szerokość i wysokość, więc nie musisz sam liczyć pikseli. Samo ustawienie wstępne wypełnia płótno przez kadrowanie (`fit: "cover"`). Ustaw `fit: "contain"`, aby zamiast tego dodać pasy, a `background`, aby wybrać kolor wypełnienia. API odrzuca nieznany identyfikator ustawienia wstępnego.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Rozmiary fizyczne {#physical-sizes}

Ustaw `unit` na `cm`, `mm` lub `in`, aby podać `width` i `height` jako rozmiar drukowany zamiast siatki pikseli. Każdy bok jest przeliczany na piksele przy `dpi` za pomocą `Math.round`, więc 3,5 cm przy 300 DPI daje 413 px. Podaj jeden wymiar, a drugi wynika ze współczynnika proporcji źródła, tak samo jak w trybie pikseli.

Tryb fizyczny stosuje limit 16383 pikseli na bok i całkowity limit pikseli do przeliczonego rozmiaru, a nie do liczby, którą wysłano. Zapisuje DPI w znaczniku gęstości pliku wyjściowego, dzięki czemu plik drukuje się w żądanym rozmiarze. `dpi` domyślnie wynosi 300 i przyjmuje liczby całkowite od 1 do 2400.

Rozmiaru fizycznego nie można łączyć z `percentage` ani `preset`. Jest on również odrzucany dla animowanych APNG, wielostronicowych TIFF-ów i formatów wyjściowych, które nie mogą przechowywać znacznika gęstości (WebP, GIF, AVIF, JXL). Najpierw przekonwertuj plik na PNG, JPEG lub TIFF albo zmień rozmiar w pikselach.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Zmiana rozmiaru procentowa:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Zmiana rozmiaru na rozmiar drukowany:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Uwagi {#notes}

- Maksymalny wymiar to 16383 piksele na każdej osi (limit Sharp/libvips).
- Format wyjściowy odpowiada formatowi wejściowemu. Pliki wejściowe HEIC, RAW, PSD i SVG są automatycznie dekodowane przed przetwarzaniem.
- Orientacja EXIF jest automatycznie stosowana przed zmianą rozmiaru.
- Flaga `withoutEnlargement` jest przydatna przy przetwarzaniu wsadowym, gdzie niektóre obrazy mogą już być mniejsze niż cel.

---
description: "Kadruj studyjne zdjęcia produktów wokół obiektu i podbijaj ekspozycję dla każdego obrazu, używając usuwania tła AI do kadrowania."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 7a4060ee4536
i18n_hash_version: 2
---

# Wykończenie zdjęcia produktu {#product-photo-finish}

Znajduje obiekt na studyjnym zdjęciu produktu, kadruje wokół niego z marginesem i podbija ekspozycję każdego obrazu. Narzędzie jest przeznaczone do wszystkiego, co sfotografowano na jednolitym tle studyjnym: kadr podąża za obiektem, a nie za tłem, więc gradientowe tła, miękkie cienie i rekwizyty dotykające krawędzi kadru nie zaburzają wyniku tak jak w przypadku Auto Trim w Smart Crop.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Przetwarzanie:** asynchroniczne (zwraca 202, stan sprawdzaj przez SSE pod `/api/v1/jobs/{jobId}/progress`)

**Pakiet modelu:** `background-removal` (4-5 GB), wymagany dla każdego obrazu

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| file | file | Tak | - | Plik obrazu (multipart) |
| margin | integer | Nie | `6` | Odstęp wokół obiektu, w procentach rozmiaru obiektu, rozłożony na obie strony (0-50). Wartość domyślna zostawia 3% z każdej strony. Znaczenie takie samo jak margines w trybie trim w Smart Crop |
| liftStrength | number | Nie | `1` | Mnożnik podbicia ekspozycji (0-2). `0` pozostawia ekspozycję bez zmian, a `1` to skalibrowana reguła |
| backdrop | string | Nie | `"keep"` | `keep` zostawia w kadrze oryginalne tło. `color` spłaszcza obiekt na kolorze `backgroundColor` |
| backgroundColor | string | Nie | `"#ffffff"` | Sześciocyfrowy kolor szesnastkowy używany, gdy `backdrop` ma wartość `color` |
| outputFormat | string | Nie | `"png"` | `png`, `jpeg`, `webp` lub `avif` |
| quality | integer | Nie | `95` | Jakość wyjściowa dla `jpeg`, `webp` i `avif` (1-100). PNG jest zawsze bezstratny |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Odpowiedź {#response}

### Odpowiedź początkowa (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Wynik końcowy (przez SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Jak to działa {#how-it-works}

1. Usuwanie tła daje maskę w pełnej rozdzielczości. Obiektem jest ramka wokół każdego piksela o alfa równej 40 lub więcej. Bardziej miękkie piksele, na przykład cień, zostają poza nią.
2. Ramka powiększa się o `margin` i jest wycinana z oryginalnego zdjęcia, więc margines to prawdziwe tło, a nie dodane płótno.
3. Mediana krawędzi i średnia luminancja środka są mierzone na pomniejszonym obrazie.
4. Podbicie gamma jest stosowane w pełnej rozdzielczości: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Ciemne obiekty dostają najmocniejsze podbicie, a jasna porcelana prawie się nie zmienia. `liftStrength` skaluje, jak daleko gamma odchodzi od 1.
5. Tło z medianą krawędzi poniżej 60 jest traktowane jako czarne i nigdy nie jest rozjaśniane. Niewielkie przesunięcie punktu czerni, o jedną czwartą drogi do poziomu tła i nie więcej niż 20, pogłębia czernie, zachowując odrobinę szarości.
6. Gdy `backdrop` ma wartość `color`, obiekt jest spłaszczany na wybranym kolorze.

## Uwagi {#notes}

- Wymaga pakietu funkcji **background-removal**. Jeśli nie jest zainstalowany, zwraca `409` z kodem `FEATURE_NOT_INSTALLED`.
- Zadanie kończy się błędem danych wejściowych, gdy na obrazie nie znaleziono obiektu.
- Animowane pliki GIF, WebP i APNG oraz wielostronicowe TIFF-y są odrzucane z kodem `400` i kodem błędu `MULTI_FRAME_UNSUPPORTED`, ponieważ narzędzie wykańcza jeden obraz naraz. Najpierw podziel plik na osobne obrazy.
- 16-bitowy PNG lub TIFF pozostaje 16-bitowy, gdy format wyjściowy to PNG, a `backdrop` ma wartość `keep`. Przy kolorowym tle lub wyjściu JPEG, WebP albo AVIF wynik jest 8-bitowy.
- Wszystko poza marginesem, siłą podbicia, tłem i formatem wyjściowym jest wyznaczane dla każdego obrazu osobno. Wartości domyślne skalibrowano na jednym zestawie ręcznie edytowanych zdjęć studyjnych, więc dostosuj `liftStrength` według uznania.

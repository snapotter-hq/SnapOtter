---
description: "Rysuj strzałki, kształty, objaśnienia tekstowe, zakreślenia i obszary rozmycia na obrazie."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 4d54e01fec12
i18n_hash_version: 2
---

# Adnotacje na obrazie {#annotate}

Oznaczaj obraz strzałkami, prostokątami, kołami, liniami, tekstem, odręcznymi pociągnięciami, zakreśleniami i obszarami rozmycia. Narzędzie od razu otwiera się na płótnie do rysowania z czerwoną strzałką jako domyślną, więc zrzut ekranu można opisać w kilka sekund.

## Korzystanie z płótna {#using-the-canvas}

Prześlij obraz, wybierz narzędzie i przeciągnij po obrazie, aby rysować. Płótno korzysta z tej samej sceny rysowania co edytor obrazów, więc obiekty pozostają edytowalne do czasu ich zastosowania.

| Narzędzie | Skrót | Co rysuje |
|------|----------|---------------|
| Strzałka | `A` | Strzałkę od miejsca naciśnięcia do miejsca puszczenia przycisku |
| Prostokąt | `R` | Prostokąt |
| Koło | `O` lub `E` | Elipsę. Przytrzymaj Shift, aby uzyskać idealne koło |
| Linia | `L` | Linię prostą. Przytrzymaj Shift, aby wyrównać ją do osi |
| Tekst | `T` | Kliknij, a potem wpisz tekst |
| Rysuj | `D` | Odręczne pociągnięcie |
| Zakreślacz | `H` | Półprzezroczyste pociągnięcie zakreślacza |
| Rozmyj | `B` | Rozmyty obszar, do ukrywania poufnych szczegółów |
| Zaznacz | `V` | Zaznacza, przesuwa i zmienia rozmiar umieszczonych obiektów |

Cofnięcie to `Ctrl+Z` (`Cmd+Z` w macOS), a ponowienie to `Ctrl+Shift+Z` lub `Ctrl+Y`. `Delete` lub `Backspace` usuwa zaznaczone obiekty. Skróty są ignorowane podczas pisania w polu tekstowym.

### Elementy sterujące panelu {#panel-controls}

- **Kolor:** rząd próbek oraz własny selektor koloru. Domyślnie jest to czerwony (`#EF4444`).
- **Wypełnienie kształtu:** `Outline`, `Tint` lub `Solid`, dla prostokątów i kół.
- **Grubość linii:** grubość linii. Domyślnie 4 px.
- **Rozmiar czcionki:** dla narzędzia Tekst.
- **Rozmiar rozmycia** i **Siła rozmycia:** dla narzędzia Rozmyj.
- **Cofnij**, **Ponów**, **Usuń zaznaczone**, **Wyczyść wszystko** i **Dopasuj do widoku**.
- **Format wyjściowy:** `Same as original`, PNG, JPEG, WebP, AVIF lub TIFF, z suwakiem **Jakość** dla formatów stratnych.

Przycisk **Zastosuj adnotacje** pozostaje nieaktywny, dopóki nie narysujesz co najmniej jednej adnotacji.

### Po zastosowaniu {#after-you-apply}

Serwer renderuje adnotacje na oryginalnym obrazie w pełnej rozdzielczości, a wynik otwiera się w porównaniu przed i po. Kliknij **Dostosuj ustawienia**, aby wrócić na płótno z obiektami na swoich miejscach, zmień je i zastosuj ponownie. Opuszczenie narzędzia czyści płótno.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Przyjmuje dane formularza multipart z obrazem `file` i polem JSON `settings`. Możesz wysłać jeszcze jedną część `file`: przezroczysty plik PNG nakładany na obraz (zobacz [Tryb nakładki](#overlay-mode)).

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| annotations | array | Nie | `[]` | Do 200 elementów adnotacji, rysowanych po kolei (zobacz niżej) |
| format | string | Nie | `"auto"` | `auto` zachowuje format wejściowy. W przeciwnym razie `png`, `jpeg`, `jpg`, `webp`, `avif` lub `tiff` |
| quality | number | Nie | `95` | Jakość wyjściowa dla formatów stratnych (1 do 100) |

### Elementy adnotacji {#annotation-items}

Współrzędne i rozmiary podawane są w pikselach obrazu źródłowego.

| Pole | Typ | Domyślny | Opis |
|-------|------|---------|-------------|
| type | string | - | Wymagane. `arrow`, `rect`, `ellipse`, `line`, `text` lub `blur` |
| x, y | number | `0` | Lewy górny róg (punkt początkowy dla `arrow` i `line`; początek tekstu dla `text`). 0 do 50000 |
| width, height | number | `100` | Rozmiar kształtu lub obszaru rozmycia. 1 do 50000 |
| x2, y2 | number | - | Punkt końcowy dla `arrow` i `line`. Gdy pominięty, koniec znajduje się w punkcie `x + width`, `y` |
| points | number[] | - | Płaska lista współrzędnych. Dla `arrow` i `line` pierwsze cztery wartości (`x1, y1, x2, y2`) zastępują pozostałe pola położenia. Do 2000 wartości |
| text | string | - | Tekst elementu `text`, do 1000 znaków |
| color | string | `"#EF4444"` | Kolor linii, strzałki lub tekstu w formacie hex (`#RRGGBB`) |
| fill | string | - | Kolor wypełnienia dla `rect` i `ellipse`. Gdy pominięty, kształt ma tylko kontur. W przypadku strzałek koloruje tylko grot |
| strokeWidth | number | `4` | Grubość linii (1 do 100) |
| fontSize | number | `28` | Rozmiar tekstu w pikselach (8 do 300) |
| opacity | number | `1` | Od `0.05` do `1` |
| blurSigma | number | `12` | Siła rozmycia dla elementów `blur` (1 do 100) |

## Przykładowe żądanie {#example-request}

Strzałka, obszar w ramce i podpis:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Rozmycie obszaru, na przykład adresu e-mail:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Tryb nakładki {#overlay-mode}

Wyślij drugą część `file` z przezroczystym plikiem PNG, aby nałożyć na obraz własną warstwę rysunku. Nakładka jest rozciągana do rozmiaru obrazu, więc powinna mieć takie same proporcje jak obraz. W ten sposób płótno w przeglądarce przesyła swój rysunek. Można to połączyć z `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Uwagi {#notes}

- Elementy są rysowane w podanej kolejności: najpierw na oryginalne piksele nakładane są obszary rozmycia, a pozostałe elementy rysowane są na wierzchu. Rozmycie nigdy nie zmiękcza strzałki ani tekstu umieszczonych nad nim.
- Animowane pliki wejściowe GIF, WebP i APNG zachowują wszystkie klatki, a każda klatka otrzymuje te same adnotacje.
- Tekst używa domyślnej czcionki bezszeryfowej serwera i zawija się przy prawej krawędzi obrazu. Tekst, który byłby zbyt duży, jest odrzucany z błędem 400. Użyj mniejszego rozmiaru czcionki lub krótszego tekstu.
- Rozmycie jest w pliku wyjściowym nieodwracalne: zakrytych pikseli nie da się odzyskać z wyniku.
- Gdy `format` ma wartość `auto`, format wyjściowy odpowiada wejściowemu. Pliki wejściowe HEIC, RAW, PSD i SVG są dekodowane przed przetwarzaniem.

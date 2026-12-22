---
description: "Dopasuj film do proporcji społecznościowych za pomocą jednolitych pasów, rozmytego wypełnienia lub przycięcia."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 37ef41e64043
i18n_hash_version: 2
---

# Dopełnienie proporcji {#aspect-pad}

Dopasuj film do docelowych proporcji obrazu. Narzędzie może dodać jednolite kolorowe pasy, wypełnić dodatkowe miejsce rozmytymi kopiami filmu lub przyciąć kadr do docelowego kształtu.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Przyjmuje dane formularza multipart z plikiem wideo oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| target | string | Nie | `"9:16"` | Docelowe proporcje obrazu: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` lub `custom` |
| ratioW | integer | Nie | `1` | Szerokość proporcji niestandardowych (1-100), używana gdy `target` ma wartość `custom` |
| ratioH | integer | Nie | `1` | Wysokość proporcji niestandardowych (1-100), używana gdy `target` ma wartość `custom` |
| fill | string | Nie | `"pad"` | Sposób osiągnięcia docelowych proporcji: `pad`, `blur` lub `crop` |
| color | string | Nie | `"#000000"` | Kolor szesnastkowy pasów, gdy `fill` ma wartość `pad` (np. `"#000000"` dla czerni) |
| blur | number | Nie | `20` | Sigma rozmycia gaussowskiego tła, gdy `fill` ma wartość `blur` (2-50) |

## Presety i tryby wypełnienia {#presets-and-fill-modes}

Cztery presety obejmują najczęstsze formaty społecznościowe. Wynik zachowuje rozdzielczość źródła, więc kanwa rośnie (lub jest przycinana) wokół filmu, zamiast być renderowana w stałym rozmiarze pikseli.

| Preset | Typowe zastosowanie |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Relacje |
| `4:5` | Posty w kanale Instagrama |
| `1:1` | Kwadratowe posty w kanale |
| `16:9` | YouTube i inne filmy poziome |

Dla innego kształtu ustaw `target` na `custom` i podaj `ratioW` oraz `ratioH` jako liczby całkowite od 1 do 100. Na przykład `ratioW: 21` i `ratioH: 9` dają kadr ultrapanoramiczny 21:9.

Ustawienie `fill` decyduje, co stanie się z przestrzenią między filmem a docelowymi proporcjami:

| Tryb | Wynik |
|------|--------|
| `pad` | Zachowuje kadr w natywnym rozmiarze i dodaje wokół jednolite pasy w kolorze `color`. |
| `blur` | Zachowuje kadr w natywnym rozmiarze na rozmytej, przeskalowanej kopii filmu. `blur` ustawia siłę rozmycia od 2 do 50. |
| `crop` | Skaluje film tak, aby pokrył docelowy kształt, i przycina nadmiar. Kanwa to największe docelowe proporcje mieszczące się w źródle, więc przycinanie nigdy nie powiększa filmu. |

Na przykład, aby przyciąć poziomy klip do posta w kanale Instagrama:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Uwagi {#notes}

- Jeśli źródło już odpowiada docelowym proporcjom, nie ma pasów do dodania, a wynik zachowuje wymiary źródła.
- Użyj `9:16` dla pionowych/portretowych formatów mediów społecznościowych (TikTok, Reels, Shorts) i `4:5` dla postów w kanale Instagrama, które pokazują więcej pionowej przestrzeni niż 1:1 bez wysokości całego Reela.
- Ścieżka audio jest kopiowana bez ponownego kodowania, a wynik zachowuje kontener wejściowy.
- Aby uzyskać rozmyte wypełnienie zamiast jednolitego koloru, ustaw `fill` na `blur`.

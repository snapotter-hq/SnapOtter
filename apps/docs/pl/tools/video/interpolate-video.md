---
description: "Zwiększa liczbę klatek na sekundę wideo, generując nowe klatki pośrednie."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 6e26e1df522e
i18n_hash_version: 2
---

# Interpolacja wideo {#interpolate-video}

Zwiększa liczbę klatek na sekundę, generując klatki pośrednie z estymacją ruchu. Klip 30 fps staje się prawdziwym 60 fps zamiast duplikowania każdej klatki. To obciąża CPU i działa znacznie wolniej niż [Zmień FPS](/pl/tools/video/change-fps).

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Przyjmuje dane multipart z plikiem wideo i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| mode | string | Nie | `fps` | `fps` ustawia bezwzględną docelową liczbę klatek. `multiplier` mnoży wartość źródłową |
| fps | number | Nie | `60` | Docelowa liczba klatek (1-240), używana gdy `mode` to `fps` |
| multiplier | number | Nie | `2` | Mnożnik liczby klatek źródła, `2` lub `4`, używany gdy `mode` to `multiplier` |
| quality | string | Nie | `standard` | `standard` lub `high`. `high` poszerza wyszukiwanie ruchu i kosztuje znacznie więcej CPU |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Uwagi {#notes}

- Wynik zachowuje kontener i dźwięk źródła. Ścieżka audio jest kopiowana, więc jej czas trwania i synchronizacja się nie zmieniają.
- Estymacja ruchu ma problem z zasłonięciami i ostrymi cięciami, co może rozmazywać krawędzie. Jakość `high` szuka szerzej, ale tego nie usuwa.
- Mnożnik wymaga odczytanej liczby klatek źródła. Plik bez liczby klatek lub z wartością `0/0` zwraca 400 i prosi o docelową liczbę klatek.
- Narzędzie działa jako długie zadanie. Dziesięciominutowy klip 1080p przy 2x może zająć wiele minut.

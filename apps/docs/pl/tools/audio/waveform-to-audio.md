---
description: "Odtwórz obwiednię audio z obrazu fali dźwiękowej."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: da1f8a707d25
i18n_hash_version: 2
---

# Fala dźwiękowa na audio {#waveform-to-audio}

Zamień obraz fali dźwiękowej z powrotem w dźwięk. Wynik podąża za obwiednią amplitudy obrazu, a nie za oryginalnym nagraniem. Obraz fali przechowuje głośność w czasie i traci fazę oraz zawartość częstotliwościową oryginału, więc to narzędzie zapisuje nowy ton lub szum ukształtowany przez tę obwiednię.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Przyjmuje dane formularza multipart z plikiem obrazu i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| duration | number | Nie | `5` | Długość wyjścia w sekundach (0.5 do 120) |
| carrier | string | Nie | `"tone"` | `tone` lub `noise`; sygnał kształtowany przez obwiednię |
| frequency | number | Nie | `220` | Wysokość tonu w Hz (40 do 12000); pomijana przy szumie |
| gainDb | number | Nie | `0` | Wzmocnienie w dB (-30 do 24) |
| channelMode | string | Nie | `"mono"` | `mono` czyta jedną falę; `stereo` czyta dwie ułożone fale, górna lewa, dolna prawa |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Uwagi {#notes}

- Narzędzie szacuje linię bazową jako wiersz z największą ilością tuszu, pobiera jedną amplitudę na kolumnę obrazu i rozkłada te kolumny na czas wyjścia.
- Najlepsze jest jednolite tło; kolor tła jest odczytywany z narożników. Obraz bez czytelnej fali zwraca 400 zamiast cichego pliku.
- Wyjście to zawsze 16-bitowy PCM WAV przy 44,1 kHz. Mono to jeden kanał; stereo oczekuje dwóch ułożonych fal.
- To sonifikacja obrazu, nie przywracanie. Użyj oryginalnego pliku audio, gdy potrzebujesz oryginalnego dźwięku.
